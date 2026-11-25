package de.rechnum.analysis;

import de.rechnum.audit.AuditEvent;
import de.rechnum.document.DocumentActionReason;
import de.rechnum.document.Documents;
import de.rechnum.invoice.AnalysedInvoice;
import de.rechnum.invoice.AnalysedInvoice.Place;
import de.rechnum.invoice.AnalysedInvoice.Service;
import de.rechnum.invoice.AnalysedInvoice.Value;
import de.rechnum.invoice.InvoiceStatus;
import de.rechnum.invoice.Invoices;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/**
 * What a run that is done leaves behind (ADR 0039): the document's invoice if the run passed the gate, or else why the
 * document asks for a person's action (ADR 0043), and the audit entry of the analysis with its result. Written by the
 * worker in the transaction that ends the run and only while it still holds the run: a run cancelled meanwhile, because
 * its document went to the trash, leaves nothing.
 */
@Component
class AnalysisOutcome implements AnalysisWorker.RunEnd {

    private final Invoices invoices;
    private final ReadingCorrections corrections;
    private final Documents documents;
    private final JdbcClient jdbc;
    private final ApplicationEventPublisher events;

    AnalysisOutcome(
            Invoices invoices,
            ReadingCorrections corrections,
            Documents documents,
            JdbcClient jdbc,
            ApplicationEventPublisher events) {
        this.invoices = invoices;
        this.corrections = corrections;
        this.documents = documents;
        this.jdbc = jdbc;
        this.events = events;
    }

    @Override
    public void record(UUID organizationId, UUID runId, UUID documentId, Map<String, JsonNode> given) {
        var gate = given.get("gate");
        var read = given.get("read");
        var repeat = given.get("repeat");
        var repeats = repeat != null
                && Repetition.Result.REPEATS_INVOICE
                        .name()
                        .equals(repeat.path("result").asString(""));
        var result = Gate.Result.valueOf(gate.get("result").asString());
        // A document a step stopped asks for a person's action and says why; one let through no longer does, whatever
        // an earlier run said (ADR 0043).
        documents.analysed(
                organizationId,
                documentId,
                repeats
                        ? DocumentActionReason.REPEATS_INVOICE
                        : switch (result) {
                            case INVOICE -> null;
                            case NOT_AN_INVOICE -> DocumentActionReason.NOT_AN_INVOICE;
                            case SEVERAL_DOCUMENTS -> DocumentActionReason.SEVERAL_DOCUMENTS;
                        });
        var analysed = new LinkedHashMap<String, @Nullable Object>();
        analysed.put("run", runId);
        analysed.put("result", repeats ? Repetition.Result.REPEATS_INVOICE.name() : result.name());
        analysed.put("kind", read.at("/document/kind/value").asString());
        if (repeats) {
            analysed.put("repeats", repeat.get("invoice").asString());
        }
        if (gate.path("takenAsInvoice").asBoolean(false)
                || (repeat != null && repeat.path("takenAsInvoice").asBoolean(false))) {
            // A person's decision let it through (ADR 0048): the entry says so, as the gate alone did not.
            analysed.put("takenAsInvoice", true);
        }
        var assessed = given.get("assess");
        if (assessed != null) {
            // A person's corrections win over what this run read (ADR 0045): applied again to its reading.
            var corrections = invoices.corrections(organizationId, documentId);
            var invoice = corrections.isEmpty()
                    ? invoice(organizationId, documentId, read, given.get("normalise"), given.get("locate"), assessed)
                    : this.corrections.corrected(
                            organizationId, documentId, read, given.get("locate"), assessed, corrections);
            analysed.put("invoice", invoices.record(invoice));
            analysed.put("status", invoice.status().name());
        }
        // The call whose answer the run worked on; made by an earlier run of the document, if this one took it over.
        jdbc.sql("""
                        select c.model, c.model_version, c.prompt, c.prompt_version
                        from analysis_model_calls c join analysis_runs r on r.id = c.run_id
                        where r.tenant_id = ? and r.document_id = ? and c.step = 'read' and c.error is null
                        order by c.created_at desc limit 1""")
                .params(organizationId, documentId)
                .query((row, number) -> {
                    analysed.put("model", row.getString("model"));
                    analysed.put("modelVersion", row.getString("model_version"));
                    analysed.put("prompt", row.getString("prompt"));
                    analysed.put("promptVersion", row.getInt("prompt_version"));
                    return analysed;
                })
                .single();
        // Call B's prompt too, for a run that read the amounts (ADR 0050): what the invoice's amounts came from.
        jdbc.sql("""
                        select c.prompt_version
                        from analysis_model_calls c join analysis_runs r on r.id = c.run_id
                        where r.tenant_id = ? and r.document_id = ? and c.step = 'amounts' and c.error is null
                        order by c.created_at desc limit 1""")
                .params(organizationId, documentId)
                .query(Integer.class)
                .optional()
                .ifPresent(version -> {
                    analysed.put("amountsPrompt", AmountReading.PROMPT);
                    analysed.put("amountsPromptVersion", version);
                });
        // No person acted: the entry names the model instead (ADR 0016).
        events.publishEvent(new AuditEvent(
                organizationId,
                null,
                null,
                "document.analysed",
                new AuditEvent.Target("document", documentId),
                null,
                analysed));
    }

    /** The values the assessment judged, each with what was printed, what it is as data and where it stands. */
    static AnalysedInvoice invoice(
            UUID organizationId,
            UUID documentId,
            JsonNode read,
            JsonNode normalised,
            JsonNode places,
            JsonNode assessed) {
        var values = new ArrayList<Value>();
        for (var group : List.of("document", "identity", "sender", "recipient")) {
            for (var field : assessed.get(group).propertyNames()) {
                var judged = assessed.get(group).get(field);
                if (judged.isNull()) {
                    // Not printed: nothing was read.
                    continue;
                }
                var answer = read.get(group).get(field);
                var place = places.path(group).path(field);
                values.add(new Value(
                        group + "." + field,
                        text(answer.path("text")),
                        // What the gate decided by is not printed as a value: the model's own answer is the value.
                        group.equals("document")
                                ? answer.get("value").asString()
                                : text(normalised.path(group).path(field).path("value")),
                        judged.get("confidence").asInt(),
                        judged.get("doubts")
                                .valueStream()
                                .map(JsonNode::asString)
                                .toList(),
                        place.path("status").asString("").equals("FOUND")
                                ? new Place(
                                        place.get("page").asInt(),
                                        place.get("x").asDouble(),
                                        place.get("y").asDouble(),
                                        place.get("width").asDouble(),
                                        place.get("height").asDouble())
                                : null));
            }
        }
        return new AnalysedInvoice(
                organizationId,
                documentId,
                InvoiceStatus.valueOf(assessed.get("status").asString()),
                assessed.get("average").asInt(),
                assessed.at("/thresholds/average").asInt(),
                assessed.at("/thresholds/minimum").asInt(),
                service(normalised.get("service")),
                values);
    }

    // Derived by the normalisation's rules, so no value of its own: a period printed as one text has no printed end.
    private static @Nullable Service service(JsonNode service) {
        var rule = text(service.get("rule"));
        return rule == null
                ? null
                : new Service(day(service.get("date")), day(service.get("from")), day(service.get("to")), rule);
    }

    private static @Nullable LocalDate day(JsonNode value) {
        return value.isString() ? LocalDate.parse(value.asString()) : null;
    }

    private static @Nullable String text(JsonNode value) {
        return value.isString() ? value.asString() : null;
    }
}
