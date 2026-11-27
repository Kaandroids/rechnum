package de.rechnum.analysis;

import de.rechnum.invoice.Invoices;
import de.rechnum.organization.CurrentMember;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/**
 * What the analysis made of documents, as a line under each in the inbox says it (#348): from the last run of each, and
 * the invoice it created. A document in the trash has none, as its invoice is not read (ADR 0039); its trash comes from
 * the view the document module publishes (ADR 0044). Read for the documents a page of the inbox shows, so the page can
 * ask again while one of them is being analysed without reading the list anew.
 */
@Service
class AnalysisResults {

    private final JdbcClient jdbc;
    private final Invoices invoices;
    private final CurrentMember member;

    AnalysisResults(JdbcClient jdbc, Invoices invoices, CurrentMember member) {
        this.jdbc = jdbc;
        this.invoices = invoices;
        this.member = member;
    }

    /**
     * The result for each of these documents that has one. A document has none while it is not analysed: as an exact
     * copy in doubt (ADR 0039), in the trash, or of another organization.
     */
    // One snapshot for both reads: a document deleted for good between them would leave a run without its invoice.
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    List<AnalysisResult> of(Collection<UUID> documentIds) {
        var organizationId = member.organizationId();
        var lastRuns = jdbc.sql("""
                        select distinct on (r.document_id) r.document_id, r.status, r.cannot_be_analysed,
                               r.repeats_invoice,
                               gate.output ->> 'result' as gate,
                               repeat.output ->> 'result' as repeat, repeat.output ->> 'invoice' as repeats,
                               read.output #>> '{document,kind,value}' as kind
                        from analysis_runs r
                        join document_standing d
                            on d.tenant_id = r.tenant_id and d.id = r.document_id and d.discarded_at is null
                        left join analysis_steps gate
                            on gate.tenant_id = r.tenant_id and gate.run_id = r.id and gate.step = 'gate'
                            and gate.status = 'DONE'
                        left join analysis_steps repeat
                            on repeat.tenant_id = r.tenant_id and repeat.run_id = r.id and repeat.step = 'repeat'
                            and repeat.status = 'DONE'
                        left join analysis_steps read
                            on read.tenant_id = r.tenant_id and read.run_id = r.id and read.step = 'read'
                            and read.status = 'DONE'
                        where r.tenant_id = :organization and r.document_id in (:documents)
                            and r.pipeline = 'DOCUMENT'
                        order by r.document_id, r.created_at desc, r.id desc""")
                .param("organization", organizationId)
                .param("documents", documentIds)
                .query((row, number) -> new LastRun(
                        row.getObject("document_id", UUID.class),
                        row.getString("status"),
                        row.getString("cannot_be_analysed"),
                        row.getString("gate"),
                        // As the repeat step found it, or as the run's end found it later (ADR 0050).
                        Repetition.Result.REPEATS_INVOICE.name().equals(row.getString("repeat"))
                                ? UUID.fromString(row.getString("repeats"))
                                : row.getObject("repeats_invoice", UUID.class),
                        row.getString("kind")))
                .list();
        var invoicesOf = invoices.ofDocuments(
                organizationId,
                lastRuns.stream()
                        .filter(run -> ("INVOICE".equals(run.gate()) && run.repeats() == null) || enterable(run))
                        .map(LastRun::documentId)
                        .toList());
        var repeated = invoices.named(
                organizationId,
                lastRuns.stream()
                        .map(LastRun::repeats)
                        .filter(Objects::nonNull)
                        .distinct()
                        .toList());
        var results = new ArrayList<AnalysisResult>();
        for (var run : lastRuns) {
            // A person entered the invoice the analysis could not read (ADR 0049): the document has it now.
            var entered = enterable(run) ? invoicesOf.get(run.documentId()) : null;
            var result = entered != null
                    ? invoice(run, entered)
                    : switch (run.status()) {
                        case "QUEUED", "RUNNING" -> AnalysisResult.of(run.documentId(), State.ANALYSING);
                        case "FAILED" ->
                            run.cannotBeAnalysed() == null
                                    ? AnalysisResult.of(run.documentId(), State.FAILED)
                                    : new AnalysisResult(
                                            run.documentId(),
                                            State.CANNOT_BE_ANALYSED,
                                            null,
                                            null,
                                            null,
                                            null,
                                            run.cannotBeAnalysed(),
                                            null,
                                            null);
                        case "DONE" ->
                            run.repeats() != null
                                    ? repeats(run, repeated.get(run.repeats()))
                                    : done(run, invoicesOf.get(run.documentId()));
                        // Its document went to the trash; restored, it has a newer run.
                        case "CANCELLED" -> null;
                        default ->
                            throw new IllegalStateException(
                                    "A run has the status " + run.status() + ", which the inbox does not know");
                    };
            if (result != null) {
                results.add(result);
            }
        }
        return results;
    }

    /** A run after which a person may enter the document's invoice by hand (ADR 0049). */
    private static boolean enterable(LastRun run) {
        return "FAILED".equals(run.status()) || ("DONE".equals(run.status()) && "SEVERAL_DOCUMENTS".equals(run.gate()));
    }

    private static AnalysisResult invoice(LastRun run, Invoices.OfDocument invoice) {
        return new AnalysisResult(
                run.documentId(),
                State.INVOICE,
                invoice.id(),
                invoice.number(),
                invoice.sender(),
                null,
                null,
                null,
                null);
    }

    private static AnalysisResult done(LastRun run, Invoices.@Nullable OfDocument invoice) {
        return switch (run.gate() == null ? "" : run.gate()) {
            case "INVOICE" -> {
                if (invoice == null) {
                    // The run and its invoice are committed together (ADR 0042): one without the other is a fault.
                    throw new IllegalStateException(
                            "Run of document " + run.documentId() + " passed the gate but left no invoice");
                }
                yield invoice(run, invoice);
            }
            case "NOT_AN_INVOICE" ->
                new AnalysisResult(
                        run.documentId(), State.NOT_AN_INVOICE, null, null, null, run.kind(), null, null, null);
            case "SEVERAL_DOCUMENTS" -> AnalysisResult.of(run.documentId(), State.SEVERAL_DOCUMENTS);
            default ->
                throw new IllegalStateException("Run of document " + run.documentId() + " is done without a gate");
        };
    }

    /** The invoice it repeats, as its document names it; gone if its document was deleted for good meanwhile. */
    private static AnalysisResult repeats(LastRun run, Invoices.@Nullable Named original) {
        return original == null
                // Deleted for good meanwhile: what it was is gone with it.
                ? new AnalysisResult(
                        run.documentId(), State.REPEATS_INVOICE, null, null, null, null, null, Boolean.TRUE, null)
                : new AnalysisResult(
                        run.documentId(),
                        State.REPEATS_INVOICE,
                        original.id(),
                        original.number(),
                        original.sender(),
                        null,
                        null,
                        original.inTrash(),
                        original.documentId());
    }

    private record LastRun(
            UUID documentId,
            String status,
            @Nullable String cannotBeAnalysed,
            @Nullable String gate,
            @Nullable UUID repeats,
            @Nullable String kind) {}

    /**
     * What the analysis made of a document.
     *
     * @param invoiceId the invoice, for {@code INVOICE}; the invoice it repeats, for {@code REPEATS_INVOICE}, unless
     *     that is deleted for good
     * @param number the invoice's number as printed, for {@code INVOICE} and {@code REPEATS_INVOICE}
     * @param sender the sender's name as printed, for {@code INVOICE} and {@code REPEATS_INVOICE}
     * @param kind the kind of document as call A names it, such as {@code MAHNUNG}, for {@code NOT_AN_INVOICE}
     * @param reason why it cannot be analysed, such as {@code ENCRYPTED}, for {@code CANNOT_BE_ANALYSED}
     * @param repeatsGone for {@code REPEATS_INVOICE}: whether the invoice it repeats is in the trash or deleted for
     *     good, so this document may be the only one left
     * @param repeatsDocumentId for {@code REPEATS_INVOICE}: the document of the invoice it repeats, to compare the two;
     *     null once that is deleted for good
     */
    record AnalysisResult(
            UUID documentId,
            State state,

            @Schema(
                    types = {"string", "null"},
                    format = "uuid")
            @Nullable
            UUID invoiceId,

            @Schema(types = {"string", "null"}) @Nullable String number,
            @Schema(types = {"string", "null"}) @Nullable String sender,
            @Schema(types = {"string", "null"}) @Nullable String kind,
            @Schema(types = {"string", "null"}) @Nullable String reason,
            @Schema(types = {"boolean", "null"}) @Nullable Boolean repeatsGone,

            @Schema(
                    types = {"string", "null"},
                    format = "uuid")
            @Nullable
            UUID repeatsDocumentId) {

        static AnalysisResult of(UUID documentId, State state) {
            return new AnalysisResult(documentId, state, null, null, null, null, null, null, null);
        }
    }

    enum State {
        /** Waiting for the worker, or being worked. */
        ANALYSING,
        /** Read as an invoice, which it now has. */
        INVOICE,
        /** Read as something else, such as a reminder: it asks for a person's action. */
        NOT_AN_INVOICE,
        /** The file holds several documents: it asks for a person's action. */
        SEVERAL_DOCUMENTS,
        /** The organization has this invoice already (#343): it asks for a person's action. */
        REPEATS_INVOICE,
        /** Failed in a way that may pass: a person may start it again. */
        FAILED,
        /** Trying again would not make the file readable (ADR 0040). */
        CANNOT_BE_ANALYSED
    }
}
