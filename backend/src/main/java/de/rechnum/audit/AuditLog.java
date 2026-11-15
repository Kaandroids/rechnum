package de.rechnum.audit;

import de.rechnum.identity.Accounts;
import jakarta.persistence.EntityManager;
import java.util.ArrayList;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.databind.json.JsonMapper;

/** Writes audit entries. The database adds their position, time and hashes (V9 migration). */
@Component
class AuditLog {

    // Entries about a member name the user: their copy is kept with the entry.
    private static final String MEMBER = "member";

    private final JdbcClient jdbc;
    private final Accounts accounts;
    private final JsonMapper jsonMapper;
    private final EntityManager entityManager;

    AuditLog(JdbcClient jdbc, Accounts accounts, JsonMapper jsonMapper, EntityManager entityManager) {
        this.jdbc = jdbc;
        this.accounts = accounts;
        this.jsonMapper = jsonMapper;
        this.entityManager = entityManager;
    }

    // Synchronous, in the publisher's transaction: if the entry cannot be written, the change is rolled back too.
    @EventListener
    void on(AuditEvent event) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("Audit entries are written in the transaction of the change they record");
        }
        // The change is written first: the entry follows a change that the database accepted, and every transaction
        // locks the changed rows before the organization's chain, never the other way round, which would deadlock.
        entityManager.flush();
        // Who acted, and the member an entry is about, are copied as they are now: the entry still says so once the
        // account is deleted, and does not follow the person to a later address (ADR 0017, ADR 0024).
        var people = new ArrayList<UUID>();
        if (event.actorId() != null) {
            people.add(event.actorId());
        }
        var member = MEMBER.equals(event.target().type()) ? event.target().id() : null;
        if (member != null) {
            people.add(member);
        }
        var profiles = accounts.profilesOf(people);
        var actor = event.actorId() == null ? null : profiles.get(event.actorId());
        var target = member == null ? null : profiles.get(member);
        // An entry without the copy would no longer say who acted or whom it was about once the id points nowhere.
        if ((event.actorId() != null && actor == null) || (member != null && target == null)) {
            throw new IllegalStateException("No account for a person in the audit entry: " + event.action());
        }
        jdbc.sql("""
                        insert into audit_log (tenant_id, actor_user_id, actor_email, actor_first_name, actor_last_name,
                                               actor_role, actor_org_id, action, target_type, target_id, target_email,
                                               target_first_name, target_last_name, old_value, new_value)
                        values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?::jsonb)""")
                .params(
                        event.organizationId(),
                        event.actorId(),
                        actor == null ? null : actor.email(),
                        actor == null ? null : actor.name().firstName(),
                        actor == null ? null : actor.name().lastName(),
                        event.actorRole(),
                        // Members act from the organization itself; advisors will act from their firm (ADR 0021).
                        event.actorId() == null ? null : event.organizationId(),
                        event.action(),
                        event.target().type(),
                        event.target().id(),
                        target == null ? null : target.email(),
                        target == null ? null : target.name().firstName(),
                        target == null ? null : target.name().lastName(),
                        json(event.oldValue()),
                        json(event.newValue()))
                .update();
    }

    private @Nullable String json(@Nullable Map<String, ?> value) {
        return value == null ? null : jsonMapper.writeValueAsString(value);
    }
}
