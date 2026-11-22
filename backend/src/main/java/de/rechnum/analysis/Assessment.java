package de.rechnum.analysis;

import de.rechnum.analysis.Normalisation.NotAsCallAGivesIt;
import de.rechnum.analysis.StepDescription.Kind;
import de.rechnum.document.Documents;
import de.rechnum.tenancy.RowLevelSecurity;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;

/**
 * Judges each value of an invoice by its evidence (ADR 0039) and says whether the invoice needs a person's action. A
 * value is doubtful when the model's confidence in it is below the organization's minimum, when it was not found on the
 * document, when it could not be read as what it should be, or when it is an invoice date after the day the document
 * arrived. The model's confidence is one input among these and never decides alone.
 *
 * <p>The invoice needs action when any of its values is doubtful, whichever it is, or when the average confidence over
 * all of them is below the organization's threshold: every doubtful value is to reach a person, not only those of a
 * chosen set of fields.
 *
 * <p>The output names the thresholds and the day of arrival it judged by, so a result can be traced after an
 * organization changed its thresholds: those count for invoices analysed afterwards.
 */
@Component
class Assessment implements AnalysisStep {

    // A document arrives on a day in Germany, where its invoices are dated.
    private static final ZoneId GERMANY = ZoneId.of("Europe/Berlin");

    private final JdbcClient jdbc;
    private final Documents documents;
    private final RowLevelSecurity rowLevelSecurity;
    private final TransactionTemplate transaction;

    Assessment(
            JdbcClient jdbc, Documents documents, RowLevelSecurity rowLevelSecurity, TransactionTemplate transaction) {
        this.jdbc = jdbc;
        this.documents = documents;
        this.rowLevelSecurity = rowLevelSecurity;
        this.transaction = transaction;
    }

    @Override
    public String id() {
        return "assess";
    }

    @Override
    public int version() {
        return 1;
    }

    @Override
    public StepDescription description() {
        return new StepDescription(
                Kind.CODE,
                "Judges each value by its evidence and the organization's thresholds: does the invoice need action?",
                List.of("read", "normalise", "locate"),
                List.of(
                        "for each value: the model's confidence and why the value is doubtful, if it is",
                        "the average confidence, and the thresholds and day of arrival judged by",
                        "the invoice's status: analysed, or action needed"));
    }

    @Override
    public Object run(StepContext context) {
        return transaction.execute(status -> rowLevelSecurity.inTenant(context.organizationId(), () -> {
            var thresholds = jdbc.sql("select average, minimum from analysis_thresholds")
                    .query((row, number) -> new Thresholds(row.getInt("average"), row.getInt("minimum")))
                    .optional()
                    .orElse(Thresholds.DEFAULT);
            var arrivedOn = documents
                    .arrivedAt(context.documentId())
                    // Deleted meanwhile, and its run with it: nothing of this attempt is kept.
                    .orElseThrow(() -> new IllegalStateException("The document of the run is gone"))
                    .atZone(GERMANY)
                    .toLocalDate();
            return assess(
                    context.output("read"),
                    context.output("normalise"),
                    context.output("locate"),
                    thresholds,
                    arrivedOn);
        }));
    }

    /**
     * @param arrivedOn the day the document arrived, in Germany
     * @throws NotAsCallAGivesIt if the answer is not built as call A's schema says
     */
    static Map<String, Object> assess(
            JsonNode read, JsonNode normalised, JsonNode places, Thresholds thresholds, LocalDate arrivedOn) {
        Normalisation.requireShape(read);
        var confidences = new ArrayList<Integer>();
        var doubtful = false;
        var assessed = new LinkedHashMap<String, Object>();

        // The kind is not printed as a value, so there is nothing to find or to read: the confidence alone.
        var kind = new Judged(confidence(read.at("/document/kind"), "document.kind"), new ArrayList<>());
        if (kind.confidence() < thresholds.minimum()) {
            kind.doubts().add(Doubt.LOW_CONFIDENCE.name());
        }
        confidences.add(kind.confidence());
        doubtful |= !kind.doubts().isEmpty();
        assessed.put("document", Map.of("kind", kind));

        for (var group : List.of("identity", "sender", "recipient")) {
            var fields = new LinkedHashMap<String, @Nullable Judged>();
            for (var field : read.get(group).propertyNames()) {
                var judged = judge(group, field, read, normalised, places, thresholds, arrivedOn);
                fields.put(field, judged);
                if (judged != null) {
                    confidences.add(judged.confidence());
                    doubtful |= !judged.doubts().isEmpty();
                }
            }
            assessed.put(group, fields);
        }

        // Rounded down, so the average shown is below the threshold exactly when the invoice is held to be.
        var average = confidences.stream().mapToInt(Integer::intValue).sum() / confidences.size();
        var result = new LinkedHashMap<String, Object>();
        result.put("status", doubtful || average < thresholds.average() ? Status.ACTION_NEEDED : Status.ANALYSED);
        result.put("average", average);
        result.put("thresholds", thresholds);
        result.put("arrivedOn", arrivedOn.toString());
        result.putAll(assessed);
        return result;
    }

    /** Null for a value that is not printed: there is nothing to judge, and nothing is made up for it. */
    private static @Nullable Judged judge(
            String group,
            String field,
            JsonNode read,
            JsonNode normalised,
            JsonNode places,
            Thresholds thresholds,
            LocalDate arrivedOn) {
        var value = read.get(group).get(field);
        // As the normalisation takes it: a value without text is not printed.
        if (value.isNull()
                || value.get("text").isNull()
                || Printed.plain(value.get("text").asString()).isEmpty()) {
            return null;
        }
        var confidence = confidence(value, group + "." + field);
        var doubts = new ArrayList<String>();
        if (confidence < thresholds.minimum()) {
            doubts.add(Doubt.LOW_CONFIDENCE.name());
        }
        switch (places.path(group).path(field).path("status").asString("")) {
            case "FOUND" -> {}
            case "NOT_FOUND" -> doubts.add(Doubt.NOT_ON_THE_DOCUMENT.name());
            // A scan: until such pages are read (#353), nothing shows that the value is printed.
            case "NO_TEXT" -> doubts.add(Doubt.PAGE_WITHOUT_TEXT.name());
            default -> throw new IllegalStateException("locate gave no place for " + group + "." + field);
        }
        var asData = normalised.path(group).path(field);
        if (asData.path("doubt").isString()) {
            // Named as the normalisation names it (Normalised.Doubt).
            doubts.add(asData.get("doubt").asString());
        } else if (field.equals("invoiceDate")
                && asData.path("value").isString()
                && LocalDate.parse(asData.get("value").asString()).isAfter(arrivedOn)) {
            // An invoice cannot be written after it arrived: the date is misread, or the document is not what
            // it seems. Other dates may lie ahead, as the delivery an invoice in advance announces.
            doubts.add(Doubt.AFTER_THE_DOCUMENT_ARRIVED.name());
        }
        return new Judged(confidence, doubts);
    }

    private static int confidence(JsonNode value, String name) {
        var confidence = value.path("confidence");
        if (!confidence.isInt()) {
            throw new NotAsCallAGivesIt(name + " has no confidence");
        }
        return confidence.asInt();
    }

    /**
     * @param confidence the model's own, in percent
     * @param doubts why the value is doubtful, by {@link Doubt} or {@link Normalised.Doubt}; empty if it is not
     */
    record Judged(int confidence, List<String> doubts) {}

    /**
     * What an organization asks of the model's confidence, in percent.
     *
     * @param average the least the average over an invoice's values may be
     * @param minimum the least a single value may have
     */
    record Thresholds(int average, int minimum) {

        // The product owner's choice (2026-11-22) for an organization that has not set its own.
        static final Thresholds DEFAULT = new Thresholds(85, 70);
    }

    /** Why a value is doubtful, besides what the normalisation found; shown to the person who checks the invoice. */
    enum Doubt {
        /** The model's confidence is below the organization's minimum. */
        LOW_CONFIDENCE,
        /** Every page carries text, and none holds the value: the model misread it, or made it up. */
        NOT_ON_THE_DOCUMENT,
        /** The value may stand on a page that is a picture, where nothing can be found. */
        PAGE_WITHOUT_TEXT,
        /** An invoice date after the day the document arrived. */
        AFTER_THE_DOCUMENT_ARRIVED
    }

    enum Status {
        /** Nothing is doubtful: "Analysiert". */
        ANALYSED,
        /** A value is doubtful, or the average confidence is too low: "Aktion nötig". */
        ACTION_NEEDED
    }
}
