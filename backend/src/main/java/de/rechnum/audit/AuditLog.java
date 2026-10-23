package de.rechnum.audit;

import de.rechnum.identity.Accounts;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.databind.json.JsonMapper;

/** Writes audit entries. The database adds their position, time and hashes (V9 migration). */
@Component
class AuditLog {

    private final JdbcClient jdbc;
    private final Accounts accounts;
    private final JsonMapper jsonMapper;

    AuditLog(JdbcClient jdbc, Accounts accounts, JsonMapper jsonMapper) {
        this.jdbc = jdbc;
        this.accounts = accounts;
        this.jsonMapper = jsonMapper;
    }

    // Synchronous, in the publisher's transaction: if the entry cannot be written, the change is rolled back too.
    @EventListener
    void on(AuditEvent event) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("Audit entries are written in the transaction of the change they record");
        }
        // The actor's email is copied, so the entry still says who acted once the account is deleted (ADR 0017).
        var actorEmail = event.actorId() == null ? null : accounts.emailOf(event.actorId());
        jdbc.sql("""
                        insert into audit_log (tenant_id, actor_user_id, actor_email, actor_role, actor_org_id, action,
                                               target_type, target_id, old_value, new_value)
                        values (?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?::jsonb)""")
                .params(
                        event.organizationId(),
                        event.actorId(),
                        actorEmail,
                        event.actorRole(),
                        // Members act from the organization itself; advisors will act from their firm (ADR 0021).
                        event.actorId() == null ? null : event.organizationId(),
                        event.action(),
                        event.target().type(),
                        event.target().id(),
                        json(event.oldValue()),
                        json(event.newValue()))
                .update();
    }

    private @Nullable String json(@Nullable Map<String, ?> value) {
        return value == null ? null : jsonMapper.writeValueAsString(value);
    }
}
