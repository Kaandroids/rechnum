package de.rechnum.tenancy;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import jakarta.persistence.EntityManagerFactory;
import jakarta.persistence.metamodel.EntityType;
import java.util.Arrays;
import java.util.UUID;
import org.hibernate.annotations.TenantId;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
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

        transaction.executeWithoutResult(status -> {
            rowLevelSecurity.actInTenant(b);
            assertThat(jdbc.sql("select count(*) from tenant_probes")
                            .query(Integer.class)
                            .single())
                    .isOne();
            assertThat(probes.findAll()).isEmpty();
            assertThat(probes.findById(foreign)).isEmpty();
        });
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

    @Test
    void transactionSettingsEndWithTheTransaction() {
        var a = organization();
        probe(a, "a");

        transaction.executeWithoutResult(status -> {
            rowLevelSecurity.actInTenant(a);
            assertThat(count("tenant_probes")).isOne();
        });

        assertThat(count("tenant_probes")).isZero();
    }

    @Test
    void settingsOutsideATransactionAreRejected() {
        assertThatThrownBy(() -> rowLevelSecurity.actInTenant(organization()))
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

    @Test
    void everyTableWithATenantIdHasRowLevelSecurity() {
        var tables = superuser
                .sql("""
                        select c.relname, c.relrowsecurity and c.relforcerowsecurity
                            and exists (select 1 from pg_policy p where p.polrelid = c.oid) as isolated
                        from pg_class c
                        join pg_namespace n on n.oid = c.relnamespace
                        join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
                        where n.nspname = 'public' and c.relkind = 'r'""")
                .query((rs, row) -> new TableIsolation(rs.getString("relname"), rs.getBoolean("isolated")))
                .list();

        assertThat(tables).extracting(TableIsolation::table).contains("memberships", "tenant_probes");
        assertThat(tables).filteredOn(table -> !table.isolated()).isEmpty();
    }

    // Memberships are read across organizations before one is selected; only row-level security isolates them.
    @Test
    void everyEntityWithATenantIdIsFilteredByHibernate() {
        var unfiltered = entityManagerFactory.getMetamodel().getEntities().stream()
                .map(EntityType::getJavaType)
                .filter(type -> Arrays.stream(type.getDeclaredFields())
                        .anyMatch(field ->
                                field.getName().equals("tenantId") && !field.isAnnotationPresent(TenantId.class)))
                .map(Class::getSimpleName)
                .toList();

        assertThat(unfiltered).containsExactly("Membership");
    }

    private record TableIsolation(String table, boolean isolated) {}

    private static void actAs(UUID userId, @Nullable UUID organizationId) {
        var accessToken = Jwt.withTokenValue("token").header("alg", "none").subject(userId.toString());
        if (organizationId != null) {
            accessToken.claim("org", organizationId.toString());
        }
        SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(accessToken.build()));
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

    private UUID probe(UUID organizationId, String name) {
        return superuser
                .sql("insert into tenant_probes (tenant_id, name) values (?, ?) returning id")
                .params(organizationId, name)
                .query(UUID.class)
                .single();
    }
}
