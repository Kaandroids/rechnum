package de.rechnum.audit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.audit.AuditEvent.Target;
import de.rechnum.tenancy.RowLevelSecurity;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionTemplate;

/** The audit log's chain and its append-only storage (ADR 0016, ADR 0018). */
@SpringBootTest
@Import(TestcontainersConfiguration.class)
class AuditLogIntegrationTest {

    private static final String NO_PREVIOUS_HASH = "0".repeat(64);

    @Autowired
    private ApplicationEventPublisher events;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private RowLevelSecurity rowLevelSecurity;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private Superuser superuser;

    @Test
    void theEntriesOfAnOrganizationFormAChain() {
        var organization = organization();
        var actor = user("actor@example.com");

        record(organization, actor, "member.joined", Map.of("role", "VIEWER"));
        record(organization, actor, "member.role_changed", Map.of("role", "ADMIN"));
        record(organization, actor, "member.removed", null);

        var entries = entries(organization);
        assertThat(entries).extracting(Entry::seq).containsExactly(1L, 2L, 3L);
        assertThat(entries.get(0).prevHash()).isEqualTo(NO_PREVIOUS_HASH);
        assertThat(entries.get(1).prevHash()).isEqualTo(entries.get(0).hash());
        assertThat(entries.get(2).prevHash()).isEqualTo(entries.get(1).hash());
        assertThat(firstBrokenEntry(organization)).isNull();
    }

    @Test
    void anEntryKeepsACopyOfWhoActed() {
        var organization = organization();
        var actor = user("copied@example.com");

        record(organization, actor, "member.joined", Map.of("role", "VIEWER"));

        var entry = superuser
                .sql("select actor_user_id, actor_email, actor_role, actor_org_id, new_value::text from audit_log"
                        + " where tenant_id = ?")
                .param(organization)
                .query((rs, row) -> new Object[] {
                    rs.getObject(1, UUID.class),
                    rs.getString(2),
                    rs.getString(3),
                    rs.getObject(4, UUID.class),
                    rs.getString(5)
                })
                .single();
        assertThat(entry).containsExactly(actor, "copied@example.com", "ADMIN", organization, "{\"role\": \"VIEWER\"}");
    }

    @Test
    void anEntryKeepsTheNameOfWhoActed() {
        var organization = organization();
        var actor = user("named-" + UUID.randomUUID() + "@example.com");
        superuser
                .sql("update users set first_name = 'Anna', last_name = 'Neumann' where id = ?")
                .param(actor)
                .update();

        record(organization, actor, "member.joined", null);

        var name = superuser
                .sql("select actor_first_name || ' ' || actor_last_name from audit_log where tenant_id = ?")
                .param(organization)
                .query(String.class)
                .single();
        assertThat(name).isEqualTo("Anna Neumann");
        assertThat(firstBrokenEntry(organization)).isNull();
    }

    // Entries written before names were kept must verify as they did, or every chain would break (ADR 0024).
    @Test
    void anEntryWithoutANameKeepsTheHashItHadBefore() {
        var organization = organization();
        record(organization, user("unnamed-" + UUID.randomUUID() + "@example.com"), "member.joined", null);

        var hashes = superuser
                .sql("""
                        select hash, encode(sha256(convert_to(entry.prev_hash || jsonb_build_object(
                            'id', entry.id, 'tenant_id', entry.tenant_id, 'seq', entry.seq,
                            'occurred_at', to_char(entry.occurred_at at time zone 'UTC',
                                                   'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
                            'actor_user_id', entry.actor_user_id, 'actor_email', entry.actor_email,
                            'actor_role', entry.actor_role, 'actor_org_id', entry.actor_org_id,
                            'mandate_id', entry.mandate_id, 'action', entry.action,
                            'target_type', entry.target_type, 'target_id', entry.target_id,
                            'old_value', entry.old_value, 'new_value', entry.new_value)::text, 'UTF8')), 'hex')
                        from audit_log entry where tenant_id = ?""")
                .param(organization)
                .query((rs, row) -> List.of(rs.getString(1), rs.getString(2)))
                .single();

        // The hash as the V9 migration computed it, before names were kept.
        assertThat(hashes.get(0)).isEqualTo(hashes.get(1));
    }

    @Test
    void aChangedNameBreaksTheChain() {
        var organization = organization();
        var actor = user("renamed-" + UUID.randomUUID() + "@example.com");
        superuser
                .sql("update users set first_name = 'Anna' where id = ?")
                .param(actor)
                .update();
        record(organization, actor, "member.joined", null);

        tamper("update audit_log set actor_first_name = 'Eva' where tenant_id = ?", organization);

        assertThat(firstBrokenEntry(organization)).isEqualTo(1L);
    }

    // A former member is shown as they were then, not followed to a later name or address (ADR 0024).
    @Test
    void anEntryKeepsACopyOfTheMemberItIsAbout() {
        var organization = organization();
        var member = user("member-" + UUID.randomUUID() + "@example.com");
        superuser
                .sql("update users set first_name = 'Tobias', last_name = 'Klein' where id = ?")
                .param(member)
                .update();

        recordAbout(organization, user("actor-" + UUID.randomUUID() + "@example.com"), member);

        var copy = superuser
                .sql("select target_email, target_first_name, target_last_name from audit_log where tenant_id = ?")
                .param(organization)
                .query((rs, row) -> List.of(rs.getString(1), rs.getString(2), rs.getString(3)))
                .single();
        assertThat(copy.get(0)).startsWith("member-");
        assertThat(copy.subList(1, 3)).containsExactly("Tobias", "Klein");
        assertThat(firstBrokenEntry(organization)).isNull();
    }

    @Test
    void aChangedCopyOfTheMemberBreaksTheChain() {
        var organization = organization();
        recordAbout(
                organization,
                user("actor-" + UUID.randomUUID() + "@example.com"),
                user("member-" + UUID.randomUUID() + "@example.com"));

        tamper("update audit_log set target_email = 'someone@example.com' where tenant_id = ?", organization);

        assertThat(firstBrokenEntry(organization)).isEqualTo(1L);
    }

    // An entry whose ids point nowhere would no longer say who acted or whom it was about.
    @Test
    void anEntryNeedsTheAccountsOfWhoActedAndOfTheMember() {
        var organization = organization();
        var actor = user("actor-" + UUID.randomUUID() + "@example.com");

        assertThatThrownBy(() -> recordAbout(organization, UUID.randomUUID(), actor))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> recordAbout(organization, actor, UUID.randomUUID()))
                .isInstanceOf(IllegalStateException.class);
        assertThat(entries(organization)).isEmpty();
    }

    @Test
    void eachOrganizationHasItsOwnChain() {
        var actor = user("actor-" + UUID.randomUUID() + "@example.com");
        var first = organization();
        var second = organization();
        record(first, actor, "member.joined", null);

        record(second, actor, "member.joined", null);

        assertThat(entries(second))
                .extracting(Entry::seq, Entry::prevHash)
                .containsExactly(org.assertj.core.groups.Tuple.tuple(1L, NO_PREVIOUS_HASH));
    }

    @Test
    void aChangedEntryBreaksTheChain() {
        var organization = chainOfThree();

        tamper(
                "update audit_log set new_value = '{\"role\": \"OWNER\"}' where tenant_id = ? and seq = 2",
                organization);

        assertThat(firstBrokenEntry(organization)).isEqualTo(2L);
    }

    @Test
    void aRemovedEntryBreaksTheChain() {
        var organization = chainOfThree();

        tamper("delete from audit_log where tenant_id = ? and seq = 2", organization);

        assertThat(firstBrokenEntry(organization)).isEqualTo(3L);
    }

    // A removed entry whose successor was linked to its predecessor again still leaves a gap. Renumbering as well goes
    // unnoticed by the chain alone; the signed head catches that (ADR 0018).
    @Test
    void aRemovedEntryLeavesAGapInThePositions() {
        var organization = chainOfThree();

        tamper("""
                delete from audit_log where tenant_id = ? and seq = 2;
                update audit_log set prev_hash = (select hash from audit_log where tenant_id = '%1$s' and seq = 1)
                    where tenant_id = '%1$s' and seq = 3;
                update audit_log set hash = audit_log_hash(audit_log) where tenant_id = '%1$s' and seq = 3""".formatted(organization), organization);

        assertThat(firstBrokenEntry(organization)).isEqualTo(3L);
    }

    @Test
    void theDatabaseSetsThePositionTimeAndHashes() {
        var organization = organization();

        transaction.executeWithoutResult(status -> rowLevelSecurity.inTenant(
                organization, () -> jdbc.sql("""
                        insert into audit_log (tenant_id, seq, occurred_at, action, prev_hash, hash)
                        values (?, 42, '2000-01-01', 'forged', 'forged', 'forged')""").param(organization).update()));

        var entry = entries(organization).getFirst();
        assertThat(entry.seq()).isOne();
        assertThat(entry.prevHash()).isEqualTo(NO_PREVIOUS_HASH);
        assertThat(firstBrokenEntry(organization)).isNull();
    }

    // Append-only (ADR 0016): not even the database's superuser changes entries without first switching off the
    // guard, which only an administrator of the database can.
    @Test
    void entriesCannotBeChangedOrDeleted() {
        var organization = chainOfThree();

        assertThatThrownBy(() -> transaction.executeWithoutResult(status -> rowLevelSecurity.inTenant(
                        organization,
                        () -> jdbc.sql("update audit_log set action = 'changed'")
                                .update())))
                .isInstanceOf(DataAccessException.class);
        assertThatThrownBy(() -> transaction.executeWithoutResult(status -> rowLevelSecurity.inTenant(
                        organization, () -> jdbc.sql("delete from audit_log").update())))
                .isInstanceOf(DataAccessException.class);
        assertThatThrownBy(() -> superuser
                        .sql("update audit_log set action = 'changed' where tenant_id = ?")
                        .param(organization)
                        .update())
                .isInstanceOf(DataAccessException.class);
        assertThatThrownBy(() -> superuser
                        .sql("delete from audit_log where tenant_id = ?")
                        .param(organization)
                        .update())
                .isInstanceOf(DataAccessException.class);
        assertThatThrownBy(() -> superuser.sql("truncate audit_log").update()).isInstanceOf(DataAccessException.class);
        assertThat(entries(organization)).hasSize(3);
    }

    // There is no change without its entry, and no entry without its change.
    @Test
    void anEntryIsRolledBackWithItsChange() {
        var organization = organization();
        var actor = user("rolled-back-" + UUID.randomUUID() + "@example.com");

        assertThatThrownBy(() ->
                        transaction.executeWithoutResult(status -> rowLevelSecurity.inTenant(organization, () -> {
                            publish(organization, actor, "member.joined", null);
                            throw new IllegalStateException("the change failed");
                        })))
                .isInstanceOf(IllegalStateException.class);

        assertThat(entries(organization)).isEmpty();
    }

    @Test
    void anEntryNeedsTheTransactionOfItsChange() {
        var organization = organization();

        assertThatThrownBy(() -> publish(organization, null, "member.joined", null))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void entriesWrittenAtOnceStayInOneChain() throws Exception {
        var organization = organization();
        var actor = user("concurrent-" + UUID.randomUUID() + "@example.com");

        try (var threads = Executors.newVirtualThreadPerTaskExecutor()) {
            var writes = new ArrayList<Future<?>>();
            for (var i = 0; i < 8; i++) {
                writes.add(threads.submit(() -> record(organization, actor, "member.joined", null)));
            }
            for (var write : writes) {
                write.get(10, TimeUnit.SECONDS);
            }
        }

        assertThat(entries(organization)).extracting(Entry::seq).containsExactly(1L, 2L, 3L, 4L, 5L, 6L, 7L, 8L);
        assertThat(firstBrokenEntry(organization)).isNull();
    }

    private UUID chainOfThree() {
        var organization = organization();
        var actor = user("actor-" + UUID.randomUUID() + "@example.com");
        record(organization, actor, "member.joined", Map.of("role", "VIEWER"));
        record(organization, actor, "member.role_changed", Map.of("role", "ADMIN"));
        record(organization, actor, "member.removed", null);
        return organization;
    }

    // Stands in for someone with full access to the database, who first has to switch off the guard.
    private void tamper(String sql, UUID organization) {
        superuser
                .sql("alter table audit_log disable trigger audit_log_append_only")
                .update();
        try {
            superuser.sql(sql).param(organization).update();
        } finally {
            superuser
                    .sql("alter table audit_log enable trigger audit_log_append_only")
                    .update();
        }
    }

    private void record(UUID organization, UUID actor, String action, Map<String, ?> newValue) {
        transaction.executeWithoutResult(status -> rowLevelSecurity.inTenant(organization, () -> {
            publish(organization, actor, action, newValue);
            return null;
        }));
    }

    private void publish(UUID organization, UUID actor, String action, Map<String, ?> newValue) {
        publish(organization, actor, new Target("organization", organization), action, newValue);
    }

    private void publish(UUID organization, UUID actor, Target target, String action, Map<String, ?> newValue) {
        events.publishEvent(new AuditEvent(organization, actor, "ADMIN", action, target, null, newValue));
    }

    private void recordAbout(UUID organization, UUID actor, UUID member) {
        transaction.executeWithoutResult(status -> rowLevelSecurity.inTenant(organization, () -> {
            publish(organization, actor, new Target("member", member), "member.removed", null);
            return null;
        }));
    }

    private Long firstBrokenEntry(UUID organization) {
        // Null when the chain is intact, which single() would reject.
        return superuser
                .sql("select audit_log_first_broken_entry(?)")
                .param(organization)
                .query((rs, row) -> rs.getObject(1, Long.class))
                .list()
                .getFirst();
    }

    private java.util.List<Entry> entries(UUID organization) {
        return superuser
                .sql("select seq, prev_hash, hash from audit_log where tenant_id = ? order by seq")
                .param(organization)
                .query((rs, row) -> new Entry(rs.getLong("seq"), rs.getString("prev_hash"), rs.getString("hash")))
                .list();
    }

    private UUID organization() {
        return superuser
                .sql("insert into organizations (name, type) values ('Muster GmbH', 'COMPANY') returning id")
                .query(UUID.class)
                .single();
    }

    private UUID user(String email) {
        return superuser
                .sql("insert into users (email, password_hash) values (?, 'unused') returning id")
                .param(email)
                .query(UUID.class)
                .single();
    }

    private record Entry(long seq, String prevHash, String hash) {}
}
