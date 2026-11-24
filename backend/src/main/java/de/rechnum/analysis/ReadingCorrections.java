package de.rechnum.analysis;

import de.rechnum.analysis.Assessment.Thresholds;
import de.rechnum.invoice.AnalysedInvoice;
import de.rechnum.invoice.InvoiceJudge;
import java.time.LocalDate;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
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
 * A person's corrections applied to what call A read (ADR 0045): each replaces the model's text of its field, and the
 * normalisation and the assessment run again on that, by the rules that judged the reading. The model is not asked; a
 * corrected value counts as certain and has no place on the document to be searched for.
 */
@Component
class ReadingCorrections implements InvoiceJudge {

    /** What a person may change: the values call A reads, not what the gate decided by. */
    private static final List<String> GROUPS = List.of("identity", "sender", "recipient");

    /** The place of a corrected value: a person typed it, so it is not looked for on the document. */
    static final String BY_A_PERSON = "BY_A_PERSON";

    private final JdbcClient jdbc;
    private final JsonMapper json;

    ReadingCorrections(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    /** Judged from the outputs of the document's last run that is done. In the caller's transaction and tenant. */
    @Override
    public AnalysedInvoice judge(UUID organizationId, UUID documentId, Map<String, @Nullable String> corrections) {
        var outputs = outputs(organizationId, documentId);
        return corrected(
                organizationId,
                documentId,
                outputs.get("read"),
                outputs.get("locate"),
                outputs.get("assess"),
                corrections);
    }

    @Override
    public Set<String> changeable(UUID organizationId, UUID documentId) {
        var read = outputs(organizationId, documentId).get("read");
        var fields = new LinkedHashSet<String>();
        for (var group : GROUPS) {
            read.path(group).propertyNames().forEach(field -> fields.add(group + "." + field));
        }
        return fields;
    }

    /**
     * What the document's last run that is done read, found and judged: the run that recorded its invoice, or a later
     * one that did. A run still going, or one cancelled, recorded nothing.
     */
    private Map<String, JsonNode> outputs(UUID organizationId, UUID documentId) {
        var outputs = jdbc
                .sql("""
                        select s.step, s.output from analysis_steps s
                        where s.tenant_id = ? and s.status = 'DONE' and s.step in ('read', 'locate', 'assess')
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
        if (outputs.size() != 3) {
            // The invoice was recorded by a run that judged it: one without its outputs is a fault.
            throw new IllegalStateException("No judged run of document " + documentId);
        }
        return outputs;
    }

    /**
     * The invoice as the analysis judges it with the corrections applied to a run's reading, by the thresholds and the
     * day of arrival that run was judged by. A correction of a field this reading does not have is left out: a later
     * version of call A may no longer read it, and an old correction must not stop the document's runs.
     */
    AnalysedInvoice corrected(
            UUID organizationId,
            UUID documentId,
            JsonNode read,
            JsonNode places,
            JsonNode assessed,
            Map<String, @Nullable String> corrections) {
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
        var normalised = json.valueToTree(Normalisation.normalise(correctedRead));
        var thresholds = new Thresholds(
                assessed.at("/thresholds/average").asInt(),
                assessed.at("/thresholds/minimum").asInt());
        var judged = json.valueToTree(Assessment.assess(
                correctedRead,
                (JsonNode) normalised,
                correctedPlaces,
                thresholds,
                LocalDate.parse(assessed.get("arrivedOn").asString())));
        return AnalysisOutcome.invoice(
                organizationId, documentId, correctedRead, (JsonNode) normalised, correctedPlaces, (JsonNode) judged);
    }
}
