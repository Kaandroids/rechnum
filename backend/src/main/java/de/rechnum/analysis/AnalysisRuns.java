package de.rechnum.analysis;

import de.rechnum.audit.AuditEvent;
import de.rechnum.document.DocumentDiscarded;
import de.rechnum.document.DocumentDoubtCleared;
import de.rechnum.document.DocumentRestored;
import de.rechnum.document.DocumentTakenIn;
import de.rechnum.document.Documents;
import de.rechnum.organization.CurrentMember;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Starts and ends the runs of a document as the document changes (ADR 0039). Everything here happens in the transaction
 * of the change it follows: there is no document without its run, and no run that goes on for a document in the trash.
 */
@Component
class AnalysisRuns {

    private final JdbcClient jdbc;
    private final Documents documents;
    private final CurrentMember member;
    private final ApplicationEventPublisher events;

    AnalysisRuns(JdbcClient jdbc, Documents documents, CurrentMember member, ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.documents = documents;
        this.member = member;
        this.events = events;
    }

    @EventListener
    void on(DocumentTakenIn document) {
        requireTransaction();
        // Most exact copies are discarded; reading them would be paid for nothing (ADR 0039).
        if (!document.exactCopy()) {
            queue(document.organizationId(), document.documentId());
        }
    }

    /**
     * Cancels the document's run. Its place in the queue goes with it, so a worker in the middle of a step no longer
     * holds the run: whatever the step gives afterwards, such as a model's late answer, is dropped (AnalysisWorker).
     */
    @EventListener
    void on(DocumentDiscarded document) {
        requireTransaction();
        // The run first, then its steps and its place in the queue: the order the worker takes them in.
        var cancelled =
                jdbc.sql("""
                        update analysis_runs set status = 'CANCELLED', finished_at = now()
                        where document_id = ? and status in ('QUEUED', 'RUNNING') returning id""").param(document.documentId()).query(UUID.class).list();
        for (var run : cancelled) {
            jdbc.sql("""
                            update analysis_steps
                            set status = 'FAILED', finished_at = now(), error = 'Cancelled: the document was put in the trash'
                            where run_id = ? and status = 'RUNNING'""").param(run).update();
            jdbc.sql("delete from analysis_queue where run_id = ?").param(run).update();
        }
    }

    @EventListener
    void on(DocumentRestored document) {
        requireTransaction();
        if (!document.exactCopy()) {
            queueUnlessAnalysed(document.organizationId(), document.documentId());
        }
    }

    @EventListener
    void on(DocumentDoubtCleared document) {
        requireTransaction();
        // In the trash it waits for its restore, which queues it.
        if (!document.inTrash()) {
            queueUnlessAnalysed(document.organizationId(), document.documentId());
        }
    }

    /**
     * Starts the analysis again after a run that failed in a way that may pass, with an audit entry (ADR 0016).
     *
     * @throws AnalysisStateException if the document is in the trash, cannot be analysed, or has no failed run
     */
    @Transactional
    void retry(UUID userId, UUID documentId) {
        if (documents.inTrash(documentId).orElseThrow(AnalysisNotFoundException::new)) {
            throw new AnalysisStateException("The document is in the trash");
        }
        var last = lastRun(documentId);
        if (last == null || !"FAILED".equals(last.status())) {
            throw new AnalysisStateException("The analysis has not failed");
        }
        if (last.cannotBeAnalysed() != null) {
            // Trying again would not make the document readable (ADR 0040).
            throw new AnalysisStateException("The document cannot be analysed");
        }
        UUID run;
        try {
            run = queue(member.organizationId(), documentId);
        } catch (DuplicateKeyException e) {
            // Two retries at the same moment, such as a second click: the first one's run stands.
            throw new AnalysisStateException("The analysis is running already");
        }
        events.publishEvent(new AuditEvent(
                member.organizationId(),
                userId,
                member.role(),
                "document.analysis_retried",
                new AuditEvent.Target("document", documentId),
                null,
                Map.of("run", run)));
    }

    // A document whose last run was cancelled, or that never had one, is analysed. One that was analysed, or failed,
    // stays as it is: its result holds, and a failed run is started again by a person.
    private void queueUnlessAnalysed(UUID organizationId, UUID documentId) {
        var last = lastRun(documentId);
        if (last == null || "CANCELLED".equals(last.status())) {
            queue(organizationId, documentId);
        }
    }

    private @Nullable Run lastRun(UUID documentId) {
        return jdbc.sql("""
                        select status, cannot_be_analysed from analysis_runs
                        where document_id = ? order by created_at desc, id desc limit 1""")
                .param(documentId)
                .query((row, number) -> new Run(row.getString("status"), row.getString("cannot_be_analysed")))
                .optional()
                .orElse(null);
    }

    private UUID queue(UUID organizationId, UUID documentId) {
        var run = jdbc.sql("insert into analysis_runs (tenant_id, document_id) values (?, ?) returning id")
                .params(organizationId, documentId)
                .query(UUID.class)
                .single();
        jdbc.sql("insert into analysis_queue (run_id, organization_id) values (?, ?)")
                .params(run, organizationId)
                .update();
        return run;
    }

    // Synchronous, in the transaction of the change: either both are committed or neither.
    private static void requireTransaction() {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("Runs follow a document's change in its transaction");
        }
    }

    private record Run(String status, @Nullable String cannotBeAnalysed) {}
}
