package de.rechnum.analysis;

import de.rechnum.tenancy.RowLevelSecurity;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * A person's decision that a document the analysis stopped is an invoice all the same (#348, ADR 0048). The steps that
 * stop a document read it in every run, so the decision holds when the document is analysed again; each step only the
 * decision on its own stop, so taking a document for an invoice does not let a repeat of another one through.
 */
@Component
class Takeovers {

    private final JdbcClient jdbc;
    private final RowLevelSecurity rowLevelSecurity;
    private final TransactionTemplate transaction;

    Takeovers(JdbcClient jdbc, RowLevelSecurity rowLevelSecurity, TransactionTemplate transaction) {
        this.jdbc = jdbc;
        this.rowLevelSecurity = rowLevelSecurity;
        this.transaction = transaction;
    }

    /**
     * Whether a person took the document as an invoice over this stop; read outside requests, in the run's
     * organization.
     *
     * @param stoppedAs {@code NOT_AN_INVOICE} or {@code REPEATS_INVOICE}
     */
    boolean taken(UUID organizationId, UUID documentId, String stoppedAs) {
        return Boolean.TRUE.equals(transaction.execute(status -> rowLevelSecurity.inTenant(
                organizationId,
                // Named, though row-level security lets no other organization's row through: both layers (ADR 0020).
                () -> jdbc.sql("""
                                select exists (select 1 from analysis_takeovers
                                               where tenant_id = ? and document_id = ? and stopped_as = ?)""")
                        .params(organizationId, documentId, stoppedAs)
                        .query(Boolean.class)
                        .single())));
    }
}
