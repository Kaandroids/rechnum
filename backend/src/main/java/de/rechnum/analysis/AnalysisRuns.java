package de.rechnum.analysis;

import de.rechnum.analysis.AnalysisPipeline.Kind;
import de.rechnum.audit.AuditEvent;
import de.rechnum.document.DocumentDiscarded;
import de.rechnum.document.DocumentDoubtCleared;
import de.rechnum.document.DocumentRestored;
import de.rechnum.document.DocumentTakenIn;
import de.rechnum.document.Documents;
import de.rechnum.invoice.InvoiceChanged;
import de.rechnum.invoice.InvoiceStatus;
import de.rechnum.invoice.Invoices;
import de.rechnum.invoice.PositionAccounts;
import de.rechnum.organization.CurrentMember;
import de.rechnum.ratelimit.RateLimiter;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.databind.json.JsonMapper;

/**
 * Starts and ends the runs of a document as the document changes (ADR 0039), and those of the account assignment as its
 * invoice changes (ADR 0053, 0056). Everything here happens in the transaction of the change it follows: there is no
 * document without its run, and no run that goes on for a document in the trash.
 */
@Component
class AnalysisRuns {

    private final JdbcClient jdbc;
    private final Documents documents;
    private final CurrentMember member;
    private final ApplicationEventPublisher events;
    private final RateLimiter rateLimiter;
    private final Invoices invoices;
    private final PositionAccounts positionAccounts;
    private final InvoiceTaking taking;
    private final JsonMapper json;

    AnalysisRuns(
            JdbcClient jdbc,
            Documents documents,
            CurrentMember member,
            ApplicationEventPublisher events,
            RateLimiter rateLimiter,
            Invoices invoices,
            PositionAccounts positionAccounts,
            InvoiceTaking taking,
            JsonMapper json) {
        this.json = json;
        this.positionAccounts = positionAccounts;
        this.taking = taking;
        this.rateLimiter = rateLimiter;
        this.invoices = invoices;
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
            queue(document.organizationId(), document.documentId(), Kind.DOCUMENT);
        }
    }

    /**
     * Cancels the document's runs, the account assignment's too. Its place in the queue goes with it, so a worker in
     * the middle of a step no longer holds the run: whatever the step gives afterwards, such as a model's late answer,
     * is dropped (AnalysisWorker).
     */
    @EventListener
    void on(DocumentDiscarded document) {
        requireTransaction();
        // The run first, then its steps and its place in the queue: the order the worker takes them in.
        var cancelled =
                jdbc.sql("""
                        update analysis_runs set status = 'CANCELLED', finished_at = now()
                        where document_id = ? and status in ('QUEUED', 'RUNNING') returning id""").param(document.documentId()).query(UUID.class).list();
        cancelled.forEach(run -> endCancelled(run, "Cancelled: the document was put in the trash"));
    }

    // Its steps and its place in the queue, after the run itself: the order the worker takes them in.
    private void endCancelled(UUID run, String why) {
        jdbc.sql(
                        "update analysis_steps set status = 'FAILED', finished_at = now(), error = ? where run_id = ? and status = 'RUNNING'")
                .params(why, run)
                .update();
        jdbc.sql("delete from analysis_queue where run_id = ?").param(run).update();
    }

    @EventListener
    void on(DocumentRestored document) {
        requireTransaction();
        if (!document.exactCopy()) {
            queueUnlessAnalysed(document.organizationId(), document.documentId());
        }
        // The trash cancelled its invoice's assignment too, which goes on as if the invoice were recorded now. Counted
        // as
        // a run started again, as a reading's is: trash and restore are no way around the limit.
        var assignment = lastRun(document.documentId(), Kind.ACCOUNTS);
        if (assignment != null && "CANCELLED".equals(assignment.status())) {
            assign(document.organizationId(), document.documentId(), true);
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

    @EventListener
    void on(InvoiceChanged invoice) {
        requireTransaction();
        assign(invoice.organizationId(), invoice.documentId(), false);
    }

    /**
     * Assigns an invoice's accounts again because a person asks (#538), as after a changed setting: whatever its
     * inputs, the accounts a person chose stay. Counted as a run started again, with an audit entry (ADR 0016).
     *
     * @throws AnalysisStateException if the document is in the trash or has no invoice, the invoice is checked or its
     *     reading has a doubt no one settled
     */
    @Transactional
    void assignAgain(UUID userId, UUID documentId) {
        // Held until the commit, as a retry holds it: a discard at the same moment waits, then cancels the run.
        var document = documents.hold(documentId).orElseThrow(AnalysisNotFoundException::new);
        if (document.inTrash()) {
            throw new AnalysisStateException("The document is in the trash");
        }
        var organizationId = member.organizationId();
        // The invoice too, as a person's correction or check holds it: one at the same moment waits, and either sees
        // the other's run or doubt.
        positionAccounts.hold(organizationId, documentId);
        var run = assign(organizationId, documentId, true, true);
        if (run == null) {
            throw new AnalysisStateException("The invoice is checked, has no reading without a doubt, or is gone");
        }
        var invoice = invoices.standing(organizationId, documentId).orElseThrow();
        events.publishEvent(new AuditEvent(
                organizationId,
                userId,
                member.role(),
                "invoice.accounts_assigned_again",
                new AuditEvent.Target("invoice", invoice.id()),
                null,
                Map.of("run", run)));
    }

    /**
     * Brings the invoice's account assignment in line with the invoice as it now stands (ADR 0053, 0056). It runs for
     * an invoice not checked, whose reading has no doubt, with the chart the organization uses; a run for another
     * invoice than this one is cancelled, as its answers would be for what no longer stands, and one is queued for the
     * invoice's inputs unless the last assignment had the same.
     *
     * @param again whether the run is counted as one started again
     */
    private void assign(UUID organizationId, UUID documentId, boolean again) {
        assign(organizationId, documentId, again, false);
    }

    /**
     * @param asked whether a person asked for it, which queues a run whatever its inputs
     * @return the run queued; null if none
     */
    private @Nullable UUID assign(UUID organizationId, UUID documentId, boolean again, boolean asked) {
        var invoice = invoices.standing(organizationId, documentId).orElse(null);
        var last = lastRun(documentId, Kind.ACCOUNTS);
        var active = last != null && ("QUEUED".equals(last.status()) || "RUNNING".equals(last.status()));
        // A checked invoice keeps its accounts as checked (ADR 0046). One whose reading has doubts waits for a person:
        // no accounts for values that may be read wrong, and no calls paid for them (#433).
        if (invoice == null || invoice.checked() || invoice.status() != InvoiceStatus.ANALYSED) {
            if (active) {
                stop(last.id(), "Cancelled: the invoice is checked, or its reading has a doubt");
            }
            return null;
        }
        var inputs = taking.hash(organizationId, invoice, json);
        if (asked && active && inputs.equals(last.inputsHash())) {
            // Asked twice: the run under way is for the same, and its model calls are paid for already.
            return last.id();
        }
        if (!asked && last != null && !"CANCELLED".equals(last.status()) && inputs.equals(last.inputsHash())) {
            // The same kind, positions, counterparty, tax case, place of the sender, rate and settings: a corrected
            // date leaves the accounts as they are.
            return null;
        }
        if (again) {
            rateLimiter.consume(AnalysisRateLimits.RUNS_AGAIN_PER_ORGANIZATION, organizationId.toString());
        }
        if (active) {
            stop(
                    last.id(),
                    asked
                            ? "Cancelled: a person asked for the accounts again"
                            : "Cancelled: a person changed what the accounts depend on");
        }
        return queue(organizationId, documentId, Kind.ACCOUNTS, inputs);
    }

    private void stop(UUID run, String why) {
        var cancelled = jdbc.sql("""
                        update analysis_runs set status = 'CANCELLED', finished_at = now()
                        where id = ? and status in ('QUEUED', 'RUNNING')""").param(run).update();
        if (cancelled == 1) {
            endCancelled(run, why);
        }
    }

    /**
     * Starts the analysis again after a run that failed in a way that may pass, with an audit entry (ADR 0016).
     *
     * @throws AnalysisStateException if the document is in the trash, in doubt as a copy or cannot be analysed, or has
     *     no failed run
     */
    @Transactional
    void retry(UUID userId, UUID documentId) {
        // Held until the commit: a discard at the same moment waits and then cancels the run queued here, and a
        // second retry finds this one's run.
        var document = documents.hold(documentId).orElseThrow(AnalysisNotFoundException::new);
        if (document.inTrash()) {
            throw new AnalysisStateException("The document is in the trash");
        }
        if (document.inDoubt()) {
            // An exact copy is not analysed while it is in doubt (ADR 0039).
            throw new AnalysisStateException("The document is in doubt as a copy");
        }
        var last = lastRun(documentId, Kind.DOCUMENT);
        if (last == null || !"FAILED".equals(last.status())) {
            throw new AnalysisStateException("The analysis has not failed");
        }
        if (last.cannotBeAnalysed() != null) {
            // Trying again would not make the document readable (ADR 0040).
            throw new AnalysisStateException("The document cannot be analysed");
        }
        var run = queueAfter(last, member.organizationId(), documentId);
        events.publishEvent(new AuditEvent(
                member.organizationId(),
                userId,
                member.role(),
                "document.analysis_retried",
                new AuditEvent.Target("document", documentId),
                null,
                Map.of("run", run)));
    }

    /**
     * Takes a document the analysis stopped as an invoice all the same (#348, ADR 0048): one taken for no invoice, or
     * for an invoice the organization has already. The decision is kept for every later run, and a new run goes on from
     * where the stop was; the document no longer asks for action meanwhile. With an audit entry (ADR 0016).
     *
     * @throws AnalysisStateException if the document is in the trash or in doubt as a copy, its last run did not stop
     *     it for one of these reasons, as after it was taken already
     */
    @Transactional
    void takeAsInvoice(UUID userId, UUID documentId) {
        // Held until the commit, as a retry holds it: a discard at the same moment waits, then cancels the run.
        var document = documents.hold(documentId).orElseThrow(AnalysisNotFoundException::new);
        if (document.inTrash()) {
            throw new AnalysisStateException("The document is in the trash");
        }
        if (document.inDoubt()) {
            throw new AnalysisStateException("The document is in doubt as a copy");
        }
        var last = lastRun(documentId, Kind.DOCUMENT);
        var stop = last == null || !"DONE".equals(last.status()) ? null : stopOf(last.id());
        if (stop == null) {
            throw new AnalysisStateException("The analysis did not stop the document as no invoice or a repeat");
        }
        var organizationId = member.organizationId();
        // Once per stop: a second take finds the run queued here, held as the document is, and is refused above. One
        // taken for an invoice can still be stopped as a repeat later, and be taken over that stop too.
        jdbc.sql("insert into analysis_takeovers (tenant_id, document_id, stopped_as, taken_by) values (?, ?, ?, ?)")
                .params(organizationId, documentId, stop, userId)
                .update();
        // It no longer waits for a person: the run decides now, and says so when it ends.
        documents.analysed(organizationId, documentId, null);
        var run = queueAfter(last, organizationId, documentId);
        events.publishEvent(new AuditEvent(
                organizationId,
                userId,
                member.role(),
                "document.taken_as_invoice",
                new AuditEvent.Target("document", documentId),
                Map.of("stoppedAs", stop),
                Map.of("run", run)));
    }

    /** Why the run stopped the document, if a person may take it as an invoice all the same. */
    private @Nullable String stopOf(UUID runId) {
        return jdbc.sql("""
                        select case
                                   when gate.output ->> 'result' = 'NOT_AN_INVOICE' then 'NOT_AN_INVOICE'
                                   when repeat.output ->> 'result' = 'REPEATS_INVOICE' then 'REPEATS_INVOICE'
                               end
                        from analysis_runs r
                        left join analysis_steps gate on gate.run_id = r.id and gate.step = 'gate'
                            and gate.status = 'DONE'
                        left join analysis_steps repeat on repeat.run_id = r.id and repeat.step = 'repeat'
                            and repeat.status = 'DONE'
                        where r.id = ?""").param(runId).query(String.class).optional().orElse(null);
    }

    // A document whose last run was cancelled, or that never had one, is analysed. One that was analysed, or failed,
    // stays as it is: its result holds, and a failed run is started again by a person.
    private void queueUnlessAnalysed(UUID organizationId, UUID documentId) {
        var last = lastRun(documentId, Kind.DOCUMENT);
        if (last == null) {
            queue(organizationId, documentId, Kind.DOCUMENT);
        } else if ("CANCELLED".equals(last.status())) {
            queueAfter(last, organizationId, documentId);
        }
    }

    /**
     * Queues a new run of a document after an earlier one: one that failed or was cancelled, or one whose stop a person
     * overruled (ADR 0048). The earlier run stays as it ended, to be followed afterwards; what its steps finished goes
     * over to the new run, which so goes on where the earlier one stopped instead of paying for the same answers again.
     * Limited per organization, whatever starts it: the restore or the retry answers 429 and is not done.
     */
    private UUID queueAfter(Run earlier, UUID organizationId, UUID documentId) {
        rateLimiter.consume(AnalysisRateLimits.RUNS_AGAIN_PER_ORGANIZATION, organizationId.toString());
        var run = queue(organizationId, documentId, Kind.DOCUMENT);
        jdbc.sql("""
                        insert into analysis_steps
                            (tenant_id, run_id, step, step_version, status, attempt, started_at, finished_at, output)
                        select tenant_id, ?, step, step_version, status, attempt, started_at, finished_at, output
                        from analysis_steps where run_id = ? and status = 'DONE'""").params(run, earlier.id()).update();
        return run;
    }

    private @Nullable Run lastRun(UUID documentId, Kind pipeline) {
        return jdbc.sql("""
                        select id, status, cannot_be_analysed, inputs_hash from analysis_runs
                        where document_id = ? and pipeline = ? order by created_at desc, id desc limit 1""")
                .params(documentId, pipeline.name())
                .query((row, number) -> new Run(
                        row.getObject("id", UUID.class),
                        row.getString("status"),
                        row.getString("cannot_be_analysed"),
                        row.getString("inputs_hash")))
                .optional()
                .orElse(null);
    }

    private UUID queue(UUID organizationId, UUID documentId, Kind pipeline) {
        return queue(organizationId, documentId, pipeline, null);
    }

    private UUID queue(UUID organizationId, UUID documentId, Kind pipeline, @Nullable String inputsHash) {
        var run = jdbc.sql("""
                        insert into analysis_runs (tenant_id, document_id, pipeline, inputs_hash) values (?, ?, ?, ?)
                        returning id""")
                .params(organizationId, documentId, pipeline.name(), inputsHash)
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

    /** @param inputsHash what of the invoice an assignment was queued for; null for a reading */
    private record Run(
            UUID id,
            String status,
            @Nullable String cannotBeAnalysed,
            @Nullable String inputsHash) {}
}
