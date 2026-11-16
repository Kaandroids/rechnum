package de.rechnum.audit;

import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * The lock an organization's audit entries are written under (ADR 0016). Work that must not run beside the same work of
 * that organization takes it first, such as looking for a duplicate before taking a document in (ADR 0031): two uploads
 * of one file then cannot both miss the other.
 */
@Component
public class AuditChain {

    private final JdbcClient jdbc;

    AuditChain(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Held until the current transaction ends; writing the organization's entries in it waits for nothing more. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void lock(UUID organizationId) {
        // The same key as the trigger that chains the entries (V9__create_audit_log.sql).
        jdbc.sql("select pg_advisory_xact_lock(hashtextextended('audit_log:' || ?::text, 0))")
                .param(organizationId)
                .query()
                .singleValue();
    }
}
