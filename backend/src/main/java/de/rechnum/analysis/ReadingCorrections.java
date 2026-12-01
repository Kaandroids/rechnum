package de.rechnum.analysis;

import de.rechnum.analysis.Assessment.Thresholds;
import de.rechnum.invoice.AnalysedInvoice;
import de.rechnum.invoice.InvoiceJudge;
import de.rechnum.invoice.Invoices;
import java.time.LocalDate;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * A person's corrections applied to what call A and call B read (ADR 0045, 0050): each replaces the model's text of its
 * field, and the normalisation and the assessment run again on that, by the rules that judged the reading. The model is
 * not asked; a corrected value counts as certain and has no place on the document to be searched for.
 */
@Component
class ReadingCorrections implements InvoiceJudge {

    /** What a person may change: the values call A reads, not what the gate decided by. */
    private static final List<String> GROUPS = List.of("identity", "sender", "recipient");

    /** The place of a corrected value: a person typed it, so it is not looked for on the document. */
    static final String BY_A_PERSON = "BY_A_PERSON";

    // Marks the outputs of an empty reading (ADR 0049): not a run's, so call B's empty answer stands for nothing read.
    private static final String BY_HAND = "byHand";

    private final JdbcClient jdbc;
    private final JsonMapper json;
    private final Assessment assessment;
    // The fields call A reads, as the version the analysis asks with names them.
    private final JsonNode schema;
    private final AmountCorrections amountCorrections;
    private final Invoices invoices;

    ReadingCorrections(JdbcClient jdbc, JsonMapper json, Assessment assessment, Invoices invoices) {
        this.jdbc = jdbc;
        this.json = json;
        this.assessment = assessment;
        this.invoices = invoices;
        this.schema = Prompt.load(DocumentReading.PROMPT, DocumentReading.VERSION, json)
                .schema();
        this.amountCorrections = new AmountCorrections(
                Prompt.load(AmountReading.PROMPT, AmountReading.VERSION, json).schema(),
                Prompt.load(PositionReading.PROMPT, PositionReading.VERSION, json)
                        .schema());
    }

    /**
     * Judged from the outputs of the document's last run that is done, or from an empty reading for a document no run
     * judged, whose invoice a person entered by hand (ADR 0049). In the caller's transaction and tenant.
     */
    @Override
    public AnalysedInvoice judge(UUID organizationId, UUID documentId, Map<String, @Nullable String> corrections) {
        amountCorrections.requireChoices(corrections);
        return corrected(organizationId, documentId, reading(organizationId, documentId), corrections);
    }

    @Override
    public void requireRates(Map<String, @Nullable String> given) {
        amountCorrections.requireRates(given);
    }

    @Override
    public Set<String> changeable(UUID organizationId, UUID documentId) {
        var reading = reading(organizationId, documentId);
        var read = reading.get("read");
        var fields = new LinkedHashSet<String>();
        for (var group : GROUPS) {
            read.path(group).propertyNames().forEach(field -> fields.add(group + "." + field));
        }
        // Call B's too, where the reading has them: an invoice judged before call B was read has none (ADR 0050). With
        // call C's positions beside them, as they are corrected (ADR 0052).
        var amounts = reading.get("amounts");
        if (amounts != null) {
            fields.addAll(amountCorrections.changeable(
                    PositionNormalisation.withPositions(amounts, reading.get("positions"))));
        }
        return fields;
    }

    @Override
    public boolean isChoice(String field) {
        return amountCorrections.isChoice(field);
    }

    @Override
    public boolean enterableByHand(UUID organizationId, UUID documentId) {
        // The last run, not one still going: a run under way may yet give the document its invoice.
        return jdbc.sql("""
                        select r.status = 'FAILED'
                               or (r.status = 'DONE' and gate.output ->> 'result' = 'SEVERAL_DOCUMENTS')
                        from analysis_runs r
                        left join analysis_steps gate on gate.run_id = r.id and gate.step = 'gate'
                            and gate.status = 'DONE'
                        where r.tenant_id = ? and r.document_id = ? and r.pipeline = 'DOCUMENT'
                        order by r.created_at desc, r.id desc limit 1""")
                .params(organizationId, documentId)
                .query(Boolean.class)
                .optional()
                .orElse(false);
    }

    /**
     * What an invoice is judged from: the outputs of the document's last judged run, or an empty reading for one whose
     * invoice only a person can enter (ADR 0049). Any other document without a judged run is a fault, not an empty
     * reading: judging it so would drop every value the analysis read.
     */
    private Map<String, JsonNode> reading(UUID organizationId, UUID documentId) {
        return outputs(organizationId, documentId).orElseGet(() -> {
            if (!enterableByHand(organizationId, documentId)) {
                throw new IllegalStateException("No judged run of document " + documentId);
            }
            return empty(organizationId, documentId);
        });
    }

    /**
     * What a document no run judged is judged from (ADR 0049): a reading of call A's fields with nothing read, an
     * invoice by kind, and no place on the document; judged by the organization's thresholds now and the day the
     * document arrived, as a run would be.
     */
    private Map<String, JsonNode> empty(UUID organizationId, UUID documentId) {
        var read = json.createObjectNode();
        var document = read.putObject("document");
        document.putObject("kind").put("value", "RECHNUNG").put("confidence", 100);
        document.putObject("severalDocuments").put("value", false).put("confidence", 100);
        var places = json.createObjectNode();
        places.putObject(ValuePlaces.CALL_B);
        for (var group : GROUPS) {
            var fields = read.putObject(group);
            places.putObject(group);
            schema.at("/properties/" + group + "/properties").propertyNames().forEach(fields::putNull);
        }
        var thresholds = assessment.thresholds(organizationId);
        var assessed = json.createObjectNode();
        assessed.putObject("thresholds").put("average", thresholds.average()).put("minimum", thresholds.minimum());
        assessed.put("arrivedOn", assessment.arrivedOn(documentId).toString());
        return Map.of(
                "read",
                read,
                "locate",
                places,
                "assess",
                assessed,
                "amounts",
                amountCorrections.empty(),
                BY_HAND,
                json.getNodeFactory().booleanNode(true));
    }

    /**
     * What the document's last run that is done read, found and judged: the run that recorded its invoice, or a later
     * one that did. A run still going, or one cancelled, recorded nothing; none for a document no run judged.
     */
    private Optional<Map<String, JsonNode>> outputs(UUID organizationId, UUID documentId) {
        var outputs = jdbc
                .sql("""
                        select s.step, s.output from analysis_steps s
                        where s.tenant_id = ? and s.status = 'DONE'
                          and s.step in ('read', 'locate', 'assess', 'amounts', 'positions')
                          and s.run_id = (
                            select r.id from analysis_runs r
                            join analysis_steps a on a.run_id = r.id and a.step = 'assess' and a.status = 'DONE'
                            where r.tenant_id = ? and r.document_id = ? and r.status = 'DONE'
                            order by r.created_at desc, r.id desc limit 1)""")
                .params(organizationId, organizationId, documentId)
                .query((row, number) -> Map.entry(row.getString("step"), json.readTree(row.getString("output"))))
                .list()
                .stream()
                .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
        // Call B's answer is not needed: an invoice judged before it was read has none (ADR 0050).
        return outputs.keySet().containsAll(List.of("read", "locate", "assess"))
                ? Optional.of(outputs)
                : Optional.empty();
    }

    /**
     * The invoice as the analysis judges it with the corrections applied to a run's reading, by the thresholds and the
     * day of arrival that run was judged by. A correction of a field this reading does not have is left out: a later
     * version of call A may no longer read it, and an old correction must not stop the document's runs.
     */
    AnalysedInvoice corrected(
            UUID organizationId,
            UUID documentId,
            Map<String, JsonNode> outputs,
            Map<String, @Nullable String> corrections) {
        var read = outputs.get("read");
        var places = outputs.get("locate");
        var assessed = outputs.get("assess");
        // Call C's positions beside call B's answer, as the run judged them (ADR 0052); none before call C.
        var answer = outputs.get("amounts") == null
                ? null
                : PositionNormalisation.withPositions(outputs.get("amounts"), outputs.get("positions"));
        var correctedRead = (ObjectNode) read.deepCopy();
        var correctedPlaces = (ObjectNode) places.deepCopy();
        corrections.forEach((field, text) -> {
            var parts = field.split("\\.", 2);
            if (parts.length != 2
                    || !GROUPS.contains(parts[0])
                    || !correctedRead.path(parts[0]).has(parts[1])) {
                return;
            }
            var group = (ObjectNode) correctedRead.get(parts[0]);
            if (text == null) {
                // Not on the document, as the person says: nothing to judge, as with a value the model found missing.
                group.putNull(parts[1]);
            } else {
                group.putObject(parts[1]).put("text", text).put("confidence", 100);
            }
            correctedPlaces.withObjectProperty(parts[0]).putObject(parts[1]).put("status", BY_A_PERSON);
        });
        // Call B's corrections applied to its answer, as call A's to its reading.
        JsonNode amounts = null;
        if (answer != null) {
            var placesB = places.path(ValuePlaces.CALL_B).isObject()
                    ? (ObjectNode) places.get(ValuePlaces.CALL_B).deepCopy()
                    : json.createObjectNode();
            amounts = amountCorrections.apply(answer, corrections, placesB);
            correctedPlaces.set(ValuePlaces.CALL_B, placesB);
            if (outputs.containsKey(BY_HAND) && placesB.isEmpty()) {
                // Entered by hand without amounts: nothing to judge them or the tax case by, as before call B.
                amounts = null;
            }
        }
        var normalised = json.valueToTree(Normalisation.normalise(correctedRead));
        var thresholds = new Thresholds(
                assessed.at("/thresholds/average").asInt(),
                assessed.at("/thresholds/minimum").asInt());
        var arrivedOn = LocalDate.parse(assessed.get("arrivedOn").asString());
        // Call B's values judged again too, as a corrected date may move a due date counted from it, and a check may
        // now pass or fail (ADR 0050). In the run's own terms: the day of arrival the run was judged by.
        JsonNode amountValues = null;
        Map<String, Object> judgedAmounts = null;
        if (amounts != null) {
            amountValues = PositionNormalisation.withPositions(
                    json.valueToTree(AmountNormalisation.normalise(amounts, (JsonNode) normalised, () -> arrivedOn)),
                    amounts.has("positions") ? json.valueToTree(PositionNormalisation.normalise(amounts)) : null);
            judgedAmounts = Assessment.amounts(
                    amounts,
                    amountValues,
                    correctedPlaces.path(ValuePlaces.CALL_B),
                    correctedRead,
                    (JsonNode) normalised,
                    thresholds);
        }
        // The doubts confirmed as they stand now, not as the run found them: a continuation may come after it (ADR
        // 0061).
        var confirmed = invoices.confirmed(organizationId, documentId);
        var judged = json.valueToTree(Assessment.assess(
                correctedRead,
                (JsonNode) normalised,
                correctedPlaces,
                judgedAmounts,
                thresholds,
                arrivedOn,
                confirmed));
        return AnalysisOutcome.invoice(
                organizationId,
                documentId,
                correctedRead,
                (JsonNode) normalised,
                correctedPlaces,
                (JsonNode) judged,
                amounts,
                amountValues,
                confirmed);
    }
}
