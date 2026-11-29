package de.rechnum.analysis;

import de.rechnum.audit.AuditEvent;
import de.rechnum.document.DocumentActionReason;
import de.rechnum.document.Documents;
import de.rechnum.invoice.AnalysedInvoice;
import de.rechnum.invoice.AnalysedInvoice.Computed;
import de.rechnum.invoice.AnalysedInvoice.Place;
import de.rechnum.invoice.AnalysedInvoice.Service;
import de.rechnum.invoice.AnalysedInvoice.TaxCase;
import de.rechnum.invoice.AnalysedInvoice.Value;
import de.rechnum.invoice.Invoices;
import de.rechnum.invoice.Invoices.ValueDoubt;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.JsonNodeFactory;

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
        var assessed = given.get("assess");
        AnalysedInvoice invoice = null;
        String repeatsInvoice = repeats ? repeat.get("invoice").asString() : null;
        if (assessed != null) {
            // A person's corrections win over what this run read (ADR 0045): applied again to its reading.
            var corrections = invoices.corrections(organizationId, documentId);
            invoice = corrections.isEmpty()
                    // The doubts confirmed as they stand now that the invoice is held, not as the assess step read
                    // them: a continuation may have come since (ADR 0061).
                    ? invoice(
                            organizationId,
                            documentId,
                            read,
                            given.get("normalise"),
                            given.get("locate"),
                            assessed,
                            given.get("amounts") == null
                                    ? null
                                    : PositionNormalisation.withPositions(given.get("amounts"), given.get("positions")),
                            given.get("normaliseAmounts") == null
                                    ? null
                                    : PositionNormalisation.withPositions(
                                            given.get("normaliseAmounts"), given.get("normalisePositions")),
                            invoices.confirmed(organizationId, documentId))
                    : this.corrections.corrected(organizationId, documentId, given, corrections);
            // Call B lies between the repeat step and this end, and may take minutes: another run of the same
            // invoice may have recorded it meanwhile. Asked once more here, in this transaction (ADR 0050), unless a
            // person took the document as an invoice of its own (ADR 0048).
            var takenAsItsOwn = repeat != null && repeat.path("takenAsInvoice").asBoolean(false);
            var meanwhile = takenAsItsOwn
                    ? java.util.Optional.<UUID>empty()
                    : Invoices.SameInvoice.of(invoice)
                            .flatMap(same -> invoices.repeated(organizationId, documentId, same));
            if (meanwhile.isPresent()) {
                repeats = true;
                repeatsInvoice = meanwhile.get().toString();
                invoice = null;
                // The run ends as the repeat step would have ended it, so the inbox says so. Kept with the run: the
                // repeat step's output stays as the step gave it, the evidence of what it found.
                jdbc.sql("update analysis_runs set repeats_invoice = ? where tenant_id = ? and id = ?")
                        .params(meanwhile.get(), organizationId, runId)
                        .update();
            }
        }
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
            analysed.put("repeats", repeatsInvoice);
        }
        if (gate.path("takenAsInvoice").asBoolean(false)
                || (repeat != null && repeat.path("takenAsInvoice").asBoolean(false))) {
            // A person's decision let it through (ADR 0048): the entry says so, as the gate alone did not.
            analysed.put("takenAsInvoice", true);
        }
        if (invoice != null) {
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

    /**
     * The values the assessment judged, each with what was printed, what it is as data and where it stands; call B's
     * too, with the values a rule computed and the tax case, where the run read them (ADR 0050).
     *
     * @param amounts call B's answer; null for an invoice without it, such as one a person entered
     * @param amountValues call B's normalisation; null with it
     * @param confirmed the doubts people confirmed by continuing the invoice (ADR 0061), read afresh: its status and
     *     its open doubts are judged by these, from the doubts the assessment found
     */
    static AnalysedInvoice invoice(
            UUID organizationId,
            UUID documentId,
            JsonNode read,
            JsonNode normalised,
            JsonNode places,
            JsonNode assessed,
            @Nullable JsonNode amounts,
            @Nullable JsonNode amountValues,
            Set<ValueDoubt> confirmed) {
        var values = new ArrayList<Value>();
        for (var group : List.of("document", "identity", "sender", "recipient")) {
            for (var field : assessed.get(group).propertyNames()) {
                var judged = assessed.get(group).get(field);
                if (judged.isNull()) {
                    // Not printed: nothing was read.
                    continue;
                }
                var answer = read.get(group).get(field);
                values.add(new Value(
                        group + "." + field,
                        text(answer.path("text")),
                        // What the gate decided by is not printed as a value: the model's own answer is the value.
                        group.equals("document")
                                ? answer.get("value").asString()
                                : text(normalised.path(group).path(field).path("value")),
                        judged.get("confidence").asInt(),
                        doubts(judged),
                        place(places.path(group).path(field))));
            }
        }
        var computed = new ArrayList<Computed>();
        TaxCase taxCase = null;
        var judged = assessed.at("/amounts/values");
        if (amounts != null && amountValues != null && judged.isObject()) {
            var placesB = places.path(ValuePlaces.CALL_B);
            var printedB = CallBValues.printed(amounts);
            printedB.forEach((path, printed) -> {
                var asData = CallBValues.at(amountValues, path);
                values.add(new Value(
                        path,
                        printed.get("text").asString(),
                        // A choice, such as the payment method, is its value; its evidence is what is printed.
                        asData.isString() ? asData.asString() : text(asData.path("value")),
                        judged.path(path).path("confidence").asInt(),
                        doubts(judged.path(path)),
                        place(placesB.path(path))));
            });
            for (var path : amountValues.path("computed").propertyNames()) {
                var how = amountValues.get("computed").get(path);
                var value = text(CallBValues.at(amountValues, path).path("value"));
                if (value != null) {
                    computed.add(new Computed(
                            path,
                            value,
                            how.get("rule").asString(),
                            how.get("from")
                                    .valueStream()
                                    .map(JsonNode::asString)
                                    .toList(),
                            doubts(judged.path(path))));
                }
            }
            // A check of call B's that marks one of call A's values, such as a due date before the invoice date, is
            // that value's doubt too.
            for (var index = 0; index < values.size(); index++) {
                var value = values.get(index);
                var more = doubts(judged.path(value.field()));
                if (!value.field().contains("[")
                        && judged.has(value.field())
                        && !more.isEmpty()
                        && !printedB.containsKey(value.field())) {
                    var all = new ArrayList<>(value.doubts());
                    more.stream().filter(doubt -> !all.contains(doubt)).forEach(all::add);
                    values.set(
                            index,
                            new Value(
                                    value.field(),
                                    value.printed(),
                                    value.value(),
                                    value.confidence(),
                                    all,
                                    value.place()));
                }
            }
            var hint = amountValues.path("taxCase");
            if (hint.path("case").isString()) {
                taxCase = new TaxCase(
                        hint.get("case").asString(),
                        inKeyOrder(hint.get("reasons")).toString());
            }
        }
        var found = Assessment.found(assessed);
        var thresholds = new Assessment.Thresholds(
                assessed.at("/thresholds/average").asInt(),
                assessed.at("/thresholds/minimum").asInt());
        return new AnalysedInvoice(
                organizationId,
                documentId,
                Assessment.status(found, confirmed),
                assessed.get("average").asInt(),
                thresholds.average(),
                thresholds.minimum(),
                service(normalised.get("service")),
                values,
                computed,
                taxCase,
                Assessment.open(found, confirmed),
                // Among the doubts, where the values belong; none in an output from before they were looked for (ADR
                // 0062).
                found.stream()
                        .filter(doubt -> doubt.doubt().equals(Assessment.Doubt.REQUIRED_MISSING.name()))
                        .map(ValueDoubt::field)
                        .distinct()
                        .toList());
    }

    // Each reason's keys in one order: a run's step outputs come back from jsonb in its own order, and the same
    // reasons must be the same text, as the invoice's hash proves them (ADR 0050).
    private static JsonNode inKeyOrder(JsonNode reasons) {
        var ordered = JsonNodeFactory.instance.arrayNode();
        for (var reason : reasons) {
            var entry = ordered.addObject();
            reason.propertyNames().stream().sorted().forEach(key -> entry.set(key, reason.get(key)));
        }
        return ordered;
    }

    private static List<String> doubts(JsonNode judged) {
        return judged.path("doubts").valueStream().map(JsonNode::asString).toList();
    }

    private static @Nullable Place place(JsonNode place) {
        return place.path("status").asString("").equals("FOUND")
                ? new Place(
                        place.get("page").asInt(),
                        place.get("x").asDouble(),
                        place.get("y").asDouble(),
                        place.get("width").asDouble(),
                        place.get("height").asDouble())
                : null;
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
