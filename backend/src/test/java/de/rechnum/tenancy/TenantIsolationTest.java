package de.rechnum.tenancy;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import jakarta.persistence.EntityManagerFactory;
import jakarta.persistence.metamodel.EntityType;
import java.lang.reflect.Field;
import java.sql.SQLException;
import java.util.List;
import java.util.UUID;
import javax.sql.DataSource;
import org.hibernate.annotations.TenantId;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DelegatingDataSource;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.support.TransactionTemplate;

/** Both layers of tenant isolation (ADR 0003), each checked on its own (ADR 0020). */
@SpringBootTest
@Import(TestcontainersConfiguration.class)
class TenantIsolationTest {

    @Autowired
    private TenantProbeRepository probes;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private RowLevelSecurity rowLevelSecurity;

    @Autowired
    private EntityManagerFactory entityManagerFactory;

    @Autowired
    private DataSource dataSource;

    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void hibernateFindsOnlyTheSelectedTenantsRows() {
        var a = organization();
        var b = organization();
        probe(a, "a");
        var foreign = probe(b, "b");
        actAs(user(), a);

        transaction.executeWithoutResult(status -> {
            assertThat(probes.findAll()).extracting(TenantProbe::getName).containsExactly("a");
            assertThat(probes.findById(foreign)).isEmpty();
        });
    }

    // Row-level security is pointed at the other tenant, so only Hibernate's filter is left to hide its rows.
    @Test
    void hibernateFiltersEvenWhereRowLevelSecurityAllows() {
        var a = organization();
        var b = organization();
        var foreign = probe(b, "b");
        actAs(user(), a);

        transaction.executeWithoutResult(status -> rowLevelSecurity.inTenant(b, () -> {
            assertThat(count("tenant_probes")).isOne();
            assertThat(probes.findAll()).isEmpty();
            assertThat(probes.findById(foreign)).isEmpty();
            return null;
        }));
    }

    @Test
    void hibernateWritesTheSelectedTenant() {
        var a = organization();
        actAs(user(), a);

        var id = transaction.execute(
                status -> probes.save(new TenantProbe("new")).getId());

        assertThat(superuser
                        .sql("select tenant_id from tenant_probes where id = ?")
                        .param(id)
                        .query(UUID.class)
                        .single())
                .isEqualTo(a);
    }

    @Test
    void hibernateRejectsAnotherTenantsId() {
        var a = organization();
        var b = organization();
        actAs(user(), a);

        assertThatThrownBy(() -> transaction.executeWithoutResult(status -> probes.save(new TenantProbe(b, "new"))))
                .hasStackTraceContaining("assigned tenant id differs from current tenant id");
    }

    @Test
    void withoutASelectedOrganizationHibernateFindsNothing() {
        probe(organization(), "a");
        actAs(user(), null);

        transaction.executeWithoutResult(status -> assertThat(probes.findAll()).isEmpty());
        assertThatThrownBy(() -> transaction.executeWithoutResult(status -> probes.save(new TenantProbe("new"))))
                .isInstanceOf(DataAccessException.class);
    }

    @Test
    void plainSqlSeesOnlyTheSelectedTenantsRows() {
        var a = organization();
        var b = organization();
        probe(a, "a");
        probe(b, "b");
        actAs(user(), a);

        assertThat(jdbc.sql("select name from tenant_probes")
                        .query(String.class)
                        .list())
                .containsExactly("a");
    }

    @Test
    void plainSqlCannotChangeAnotherTenantsRows() {
        var a = organization();
        var b = organization();
        var foreign = probe(b, "b");
        actAs(user(), a);

        assertThat(jdbc.sql("update tenant_probes set name = 'changed' where id = ?")
                        .param(foreign)
                        .update())
                .isZero();
        assertThat(jdbc.sql("delete from tenant_probes where id = ?")
                        .param(foreign)
                        .update())
                .isZero();
        assertThatThrownBy(() -> jdbc.sql("insert into tenant_probes (tenant_id, name) values (?, 'new')")
                        .param(b)
                        .update())
                .isInstanceOf(DataAccessException.class);
        assertThat(superuser
                        .sql("select name from tenant_probes where tenant_id = ?")
                        .param(b)
                        .query(String.class)
                        .list())
                .containsExactly("b");
    }

    @Test
    void withoutATenantPlainSqlSeesNothing() {
        var a = organization();
        member(a, user());
        probe(a, "a");

        assertThat(count("tenant_probes")).isZero();
        assertThat(count("memberships")).isZero();
        assertThat(count("organizations")).isZero();
    }

    // Connections are pooled: the next request must not inherit the tenant of the previous one.
    @Test
    void aPooledConnectionDoesNotKeepThePreviousTenant() {
        var a = organization();
        probe(a, "a");
        actAs(user(), a);
        assertThat(count("tenant_probes")).isOne();

        SecurityContextHolder.clearContext();

        assertThat(count("tenant_probes")).isZero();
    }

    // The connection is the pool's own, so nothing but the reset on return can have cleared it.
    @Test
    void anIdleConnectionCarriesNoTenant() throws SQLException {
        var a = organization();
        probe(a, "a");
        actAs(user(), a);
        assertThat(count("tenant_probes")).isOne();

        try (var connection = ((DelegatingDataSource) dataSource)
                        .getTargetDataSource()
                        .getConnection();
                var statement = connection.createStatement();
                var result = statement.executeQuery("select count(*) from tenant_probes")) {
            result.next();
            assertThat(result.getInt(1)).isZero();
        }
    }

    @Test
    void anotherTenantHoldsOnlyForTheWork() {
        var a = organization();
        var b = organization();
        probe(a, "a");
        probe(b, "b");
        actAs(user(), a);

        transaction.executeWithoutResult(status -> {
            assertThat(rowLevelSecurity.inTenant(b, this::probeNames)).containsExactly("b");
            assertThat(probeNames()).containsExactly("a");
        });
    }

    @Test
    void theCallersTenantIsRestoredWhenTheWorkFails() {
        var a = organization();
        var b = organization();
        probe(a, "a");
        actAs(user(), a);

        transaction.executeWithoutResult(status -> {
            assertThatThrownBy(() -> rowLevelSecurity.inTenant(b, () -> {
                        throw new IllegalArgumentException("failed");
                    }))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThat(probeNames()).containsExactly("a");
        });
    }

    @Test
    void anotherUserHoldsOnlyForTheWork() {
        var user = user();
        var other = user();
        var organization = organization();
        member(organization, other);
        actAs(user, null);

        transaction.executeWithoutResult(status -> {
            assertThat(rowLevelSecurity.asUser(other, () -> count("memberships")))
                    .isOne();
            assertThat(count("memberships")).isZero();
        });
    }

    @Test
    void settingsOutsideATransactionAreRejected() {
        assertThatThrownBy(() -> rowLevelSecurity.inTenant(organization(), () -> null))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void aUserSeesTheSelectedOrganizationsMembersAndTheirOwnMemberships() {
        var user = user();
        var colleague = user();
        var stranger = user();
        var selected = organization();
        var other = organization();
        var foreign = organization();
        var own = member(selected, user);
        var colleagues = member(selected, colleague);
        var elsewhere = member(other, user);
        member(other, stranger);
        member(foreign, stranger);
        actAs(user, selected);

        assertThat(jdbc.sql("select id from memberships").query(UUID.class).list())
                .containsExactlyInAnyOrder(own, colleagues, elsewhere);
        assertThat(jdbc.sql("select id from organizations").query(UUID.class).list())
                .containsExactlyInAnyOrder(selected, other);
    }

    @Test
    void aUserCannotJoinOrChangeAnotherOrganization() {
        var user = user();
        var selected = organization();
        var other = organization();
        var foreign = organization();
        member(selected, user);
        member(other, user);
        actAs(user, selected);

        assertThatThrownBy(() -> jdbc.sql("insert into memberships (tenant_id, user_id, role) values (?, ?, 'OWNER')")
                        .params(foreign, user)
                        .update())
                .isInstanceOf(DataAccessException.class);
        assertThat(jdbc.sql("update memberships set role = 'VIEWER' where tenant_id = ?")
                        .param(other)
                        .update())
                .isZero();
        assertThat(jdbc.sql("update organizations set name = 'Changed' where id = ?")
                        .param(other)
                        .update())
                .isZero();
        assertThatThrownBy(() -> jdbc.sql("insert into organizations (name, type) values ('New', 'COMPANY')")
                        .update())
                .isInstanceOf(DataAccessException.class);
    }

    // An emailed link opens the one row it stands for, and only to read it.
    @Test
    void aLinkHolderOnlyReadsTheRowOfTheirLink() {
        var a = organization();
        var b = organization();
        invitation(a, "hash-a");
        invitation(b, "hash-b");

        transaction.executeWithoutResult(status -> rowLevelSecurity.asLinkHolder("hash-a", () -> {
            assertThat(jdbc.sql("select token_hash from invitations")
                            .query(String.class)
                            .list())
                    .containsExactly("hash-a");
            assertThat(jdbc.sql("update invitations set declined_at = now()").update())
                    .isZero();
            assertThat(count("organizations")).isZero();
            return null;
        }));
    }

    @Test
    void aLinkHolderCannotCreateInvitations() {
        var a = organization();
        var inviter = user();

        assertThatThrownBy(() -> transaction.executeWithoutResult(status -> rowLevelSecurity.asLinkHolder(
                        "hash-new", () -> jdbc.sql("""
                                        insert into invitations (tenant_id, email, role, invited_by, token_hash, expires_at)
                                        values (?, 'x@example.com', 'OWNER', ?, 'hash-new', now() + interval '1 day')""").params(a, inviter).update())))
                .isInstanceOf(DataAccessException.class);
    }

    // Every command the application may run needs a policy, and every policy has to check the tenant.
    @Test
    void everyTableWithATenantIdHasRowLevelSecurity() {
        var tenantTables = """
                select c.oid, c.relname, c.relrowsecurity and c.relforcerowsecurity as forced
                from pg_class c
                join pg_namespace n on n.oid = c.relnamespace
                join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
                where n.nspname = 'public' and c.relkind in ('r', 'p')""";

        var tables = superuser
                .sql("select relname from (" + tenantTables + ") t")
                .query(String.class)
                .list();
        var problems =
                superuser.sql("""
                        with tenant_tables as (%s),
                        commands (command) as (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'))
                        select t.relname || ': row-level security is not forced' from tenant_tables t where not t.forced
                        union all
                        select t.relname || ': no policy for ' || c.command
                        from tenant_tables t cross join commands c
                        where has_table_privilege('rechnum_app', t.oid, c.command)
                          and not exists (select 1 from pg_policies p
                              where p.schemaname = 'public' and p.tablename = t.relname and p.cmd in (c.command, 'ALL'))
                        union all
                        select t.relname || ': policy ' || p.policyname || ' does not check the tenant'
                        from tenant_tables t
                        join pg_policies p on p.schemaname = 'public' and p.tablename = t.relname
                        where p.qual not like '%%current_tenant_id()%%'
                           or p.with_check not like '%%current_tenant_id()%%'""".formatted(tenantTables)).query(String.class).list();

        assertThat(tables).contains("memberships", "tenant_probes", "documents");
        assertThat(problems).isEmpty();
    }

    // A view runs as its owner unless it says otherwise, and would read past the reader's row-level security. Every
    // view the application may read runs as the reader (ADR 0044).
    @Test
    void everyViewTheApplicationReadsRunsAsTheReader() {
        var views = superuser.sql("""
                        select c.relname || ' ' || coalesce(array_to_string(c.reloptions, ','), '')
                        from pg_class c
                        join pg_namespace n on n.oid = c.relnamespace
                        where n.nspname = 'public' and c.relkind = 'v'
                          and has_table_privilege('rechnum_app', c.oid, 'SELECT')""").query(String.class).list();

        assertThat(views).isNotEmpty().allMatch(view -> view.contains("security_invoker=true"));
        assertThat(views).anyMatch(view -> view.startsWith("document_standing "));
    }

    // Memberships are read across organizations before one is selected, and invitations by invitees who do not belong
    // to the organization yet; only row-level security isolates them.
    @Test
    void everyEntityWithATenantIdIsFilteredByHibernate() {
        // The metamodel includes attributes inherited from mapped superclasses.
        var unfiltered = entityManagerFactory.getMetamodel().getEntities().stream()
                .filter(entity -> entity.getAttributes().stream()
                        .anyMatch(attribute -> attribute.getName().equals("tenantId")
                                && attribute.getJavaMember() instanceof Field field
                                && !field.isAnnotationPresent(TenantId.class)))
                .map(EntityType::getName)
                .toList();

        assertThat(unfiltered).containsExactlyInAnyOrder("Invitation", "Membership");
    }

    private static void actAs(UUID userId, @Nullable UUID organizationId) {
        var accessToken = Jwt.withTokenValue("token").header("alg", "none").subject(userId.toString());
        if (organizationId != null) {
            accessToken.claim("org", organizationId.toString());
        }
        SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(accessToken.build()));
    }

    private List<String> probeNames() {
        return jdbc.sql("select name from tenant_probes").query(String.class).list();
    }

    private int count(String table) {
        return jdbc.sql("select count(*) from " + table).query(Integer.class).single();
    }

    private UUID user() {
        return superuser
                .sql("insert into users (email, password_hash) values (?, 'unused') returning id")
                .param("user-" + UUID.randomUUID() + "@example.com")
                .query(UUID.class)
                .single();
    }

    private UUID organization() {
        return superuser
                .sql("insert into organizations (name, type) values ('Muster GmbH', 'COMPANY') returning id")
                .query(UUID.class)
                .single();
    }

    private UUID member(UUID organizationId, UUID userId) {
        return superuser
                .sql("insert into memberships (tenant_id, user_id, role) values (?, ?, 'ACCOUNTANT') returning id")
                .params(organizationId, userId)
                .query(UUID.class)
                .single();
    }

    private void invitation(UUID organizationId, String tokenHash) {
        superuser
                .sql("""
                        insert into invitations (tenant_id, email, role, invited_by, token_hash, expires_at)
                        values (?, ?, 'VIEWER', ?, ?, now() + interval '1 day')""")
                .params(organizationId, tokenHash + "@example.com", user(), tokenHash)
                .update();
    }

    private UUID probe(UUID organizationId, String name) {
        return superuser
                .sql("insert into tenant_probes (tenant_id, name) values (?, ?) returning id")
                .params(organizationId, name)
                .query(UUID.class)
                .single();
    }
}
