package de.rechnum.analysis;

import de.rechnum.document.DocumentTakenIn;
import java.util.UUID;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** Queues the run of a document that was taken in (ADR 0039). */
@Component
class AnalysisRuns {

    private final JdbcClient jdbc;

    AnalysisRuns(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    // Synchronous, in the transaction that commits the document: there is no document without its run, and no run of
    // a document that was never committed.
    @EventListener
    void on(DocumentTakenIn document) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("A run is queued in the transaction that takes its document in");
        }
        // Most exact copies are discarded; reading them would be paid for nothing (ADR 0039).
        if (document.exactCopy()) {
            return;
        }
        var runId = jdbc.sql("insert into analysis_runs (tenant_id, document_id) values (?, ?) returning id")
                .params(document.organizationId(), document.documentId())
                .query(UUID.class)
                .single();
        jdbc.sql("insert into analysis_queue (run_id, organization_id) values (?, ?)")
                .params(runId, document.organizationId())
                .update();
    }
}
