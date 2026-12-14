package de.rechnum.analysis;

import de.rechnum.analysis.Normalisation.NotAsCallAGivesIt;
import de.rechnum.analysis.StepDescription.Kind;
import de.rechnum.document.Documents;
import de.rechnum.invoice.Doubts;
import de.rechnum.invoice.InvoiceStatus;
import de.rechnum.invoice.Invoices;
import de.rechnum.invoice.Invoices.ValueDoubt;
import de.rechnum.tenancy.RowLevelSecurity;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;

/**
 * Judges each value of an invoice by its evidence (ADR 0039, ADR 0041) and says whether the invoice needs a person's
 * action. A value is doubtful when the model's confidence in it is below the organization's minimum, when it was not
 * found on the document, when it could not be read as what it should be, or when it is an invoice date after the day
 * the document arrived. The model's confidence is one input among these and never decides alone.
 *
 * <p>The invoice needs action only for a doubt that stops it (ADR 0062, {@link Doubts}): a value the law requires that
 * the document does not show ({@link RequiredValues}), a value that cannot be read, amounts that do not add up. Every
 * other doubt, such as a value below the organization's minimum, is found, kept and shown, and stops nothing; the
 * average confidence below its threshold only marks the invoice too.
 *
 * <p>A person who continued the invoice despite its stopping doubts confirmed them, each for the value it had (ADR
 * 0061): while every stopping doubt found is among those, for the same value, the invoice counts as having none. A
 * doubt not confirmed, such as one a later correction brought, or a confirmed one whose value a correction changed,
 * needs action again.
 *
 * <p>The output names every doubt found with its value, and the thresholds, the day of arrival and the confirmed doubts
 * it judged by, so a result can be traced after an organization changed its thresholds: those count for invoices
 * analysed afterwards.
 */
@Component
class Assessment implements AnalysisStep {

    // A document arrives on a day in Germany, where its invoices are dated.
    private static final ZoneId GERMANY = ZoneId.of("Europe/Berlin");

    private final JdbcClient jdbc;
    private final Documents documents;
    private final RowLevelSecurity rowLevelSecurity;
    private final TransactionTemplate transaction;
    private final Invoices invoices;

    Assessment(
            JdbcClient jdbc,
            Documents documents,
            RowLevelSecurity rowLevelSecurity,
            TransactionTemplate transaction,
            Invoices invoices) {
        this.jdbc = jdbc;
        this.documents = documents;
        this.invoices = invoices;
        this.rowLevelSecurity = rowLevelSecurity;
        this.transaction = transaction;
    }

    @Override
    public String id() {
        return "assess";
    }

    @Override
    public int version() {
        // 2: call B's values count in the status and the average, and are looked for on the document (ADR 0050).
        // 3: call C's positions are checked against its amounts (ADR 0052).
        // 4: their values count as call B's do, now that a person can correct them (#452).
        // 5: the doubts a person confirmed by continuing the invoice count as none (ADR 0061).
        // 6: each doubt found is named with its value, and a confirmation counts for that value only (ADR 0061).
        // 7: only stopping doubts need action, and a value the law requires that is missing is one (ADR 0062).
        return 7;
    }

    // The thresholds and the day of arrival come from the database, not from the steps before: an earlier run's
    // output was judged by what an organization asked for then (ADR 0041).
    @Override
    public boolean givesTheSameForTheSameInput() {
        return false;
    }

    @Override
    public StepDescription description() {
        return new StepDescription(
                Kind.CODE,
                "Judges each value by its evidence, marks it by the organization's thresholds and looks for the values"
                        + " the law requires: does a finding stop the invoice?",
                List.of(
                        "read",
                        "normalise",
                        "amounts",
                        "normaliseAmounts",
                        "positions",
                        "normalisePositions",
                        "locate"),
                List.of(
                        "for each value: the model's confidence and why the value is doubtful, if it is",
                        "the average confidence, and the thresholds and day of arrival judged by",
                        "for each of call B's values: the model's confidence and why it is doubtful, and the checks of"
                                + " its amounts and dates that failed",
                        "each doubt found with its value, among them each value § 14 UStG, or § 33 UStDV for a small"
                                + " invoice, requires that the document does not show, and the doubts people confirmed"
                                + " when continuing the invoice despite them, judged by",
                        "the invoice's status: analysed, or action needed for a doubt that stops it"));
    }

    /**
     * The organization's thresholds an invoice is judged by now (ADR 0041); a run's and an invoice entered by hand's
     * alike (ADR 0049). In the caller's transaction and tenant.
     */
    Thresholds thresholds(UUID organizationId) {
        // Named, though row-level security lets no other organization's row through: both layers (ADR 0020).
        return jdbc.sql("select average, minimum from analysis_thresholds where tenant_id = ?")
                .param(organizationId)
                .query((row, number) -> new Thresholds(row.getInt("average"), row.getInt("minimum")))
                .optional()
                .orElse(Thresholds.DEFAULT);
    }

    /** The day the document arrived, in Germany, which no invoice date may be after. */
    LocalDate arrivedOn(UUID documentId) {
        return dayInGermany(documents
                .arrivedAt(documentId)
                // Deleted meanwhile, and its run with it: nothing of this attempt is kept.
                .orElseThrow(() -> new IllegalStateException("The document is gone")));
    }

    @Override
    public Object run(StepContext context) {
        return transaction.execute(status -> rowLevelSecurity.inTenant(context.organizationId(), () -> {
            var thresholds = thresholds(context.organizationId());
            return assess(
                    context.output("read"),
                    context.output("normalise"),
                    context.output("locate"),
                    amounts(
                            PositionNormalisation.withPositions(context.output("amounts"), context.output("positions")),
                            PositionNormalisation.withPositions(
                                    context.output("normaliseAmounts"), context.output("normalisePositions")),
                            context.output("locate").path(ValuePlaces.CALL_B),
                            context.output("read"),
                            context.output("normalise"),
                            thresholds),
                    thresholds,
                    arrivedOn(context.documentId()),
                    invoices.confirmed(context.organizationId(), context.documentId()));
        }));
    }

    // A document that arrives at half past midnight in Germany arrived that day, though it is still the day before
    // in UTC: an invoice dated that day is not ahead of its arrival.
    static LocalDate dayInGermany(Instant arrivedAt) {
        return arrivedAt.atZone(GERMANY).toLocalDate();
    }

    /**
     * @param amounts call B's values as judged ({@link #amounts}), counted in the status and the average as call A's
     *     are (ADR 0050); null for an invoice without them, such as one a person entered without amounts
     * @param arrivedOn the day the document arrived, in Germany
     * @param confirmed the doubts people confirmed when continuing the invoice, each for its value (ADR 0061); empty if
     *     no one did
     * @throws NotAsCallAGivesIt if the answer is not built as call A's schema says
     */
    @SuppressWarnings("unchecked")
    static Map<String, Object> assess(
            JsonNode read,
            JsonNode normalised,
            JsonNode places,
            @Nullable Map<String, Object> amounts,
            Thresholds thresholds,
            LocalDate arrivedOn,
            Set<ValueDoubt> confirmed) {
        Normalisation.requireShape(read);
        var assessed = new LinkedHashMap<String, Object>();
        // Each doubt with its value's field and the value: what a person confirms (ADR 0061).
        var found = new ArrayList<ValueDoubt>();
        // Call A's values, for a check of call B's that marks one, such as a due date before the invoice date.
        var valuesA = new HashMap<String, @Nullable String>();

        // What the gate decided by. Neither is printed as a value, so there is nothing to find or to read: the
        // confidence alone. A doubtful one means the gate may have decided wrongly.
        var document = new LinkedHashMap<String, Judged>();
        for (var decided : List.of("kind", "severalDocuments")) {
            var confidence = confidence(read.at("/document/" + decided), "document." + decided);
            var doubts = belowMinimum(confidence, thresholds);
            document.put(decided, new Judged(confidence, doubts));
            var value = value(read.at("/document/" + decided + "/value"), null);
            doubts.forEach(doubt -> found.add(new ValueDoubt("document." + decided, doubt, value)));
        }
        assessed.put("document", document);
        var judgedValues = new ArrayList<Judged>(document.values());

        for (var group : List.of("identity", "sender", "recipient")) {
            var fields = new LinkedHashMap<String, @Nullable Judged>();
            for (var field : read.get(group).propertyNames()) {
                var judged = judge(group, field, read, normalised, places, thresholds, arrivedOn);
                fields.put(field, judged);
                if (judged != null) {
                    judgedValues.add(judged);
                    var value = value(
                            normalised.path(group).path(field).path("value"),
                            read.get(group).get(field).get("text"));
                    valuesA.put(group + "." + field, value);
                    judged.doubts().forEach(doubt -> found.add(new ValueDoubt(group + "." + field, doubt, value)));
                }
            }
            assessed.put(group, fields);
        }

        if (amounts != null) {
            for (var judged : ((Map<String, Map<String, Object>>) amounts.get("values")).entrySet()) {
                var value = judged.getValue();
                var doubts = (List<String>) value.get("doubts");
                // A computed value has no confidence of its own: only its doubts count.
                judgedValues.add(new Judged((Integer) value.getOrDefault("confidence", -1), doubts));
                var asSeen = value.containsKey("value") ? (String) value.get("value") : valuesA.get(judged.getKey());
                doubts.forEach(doubt -> found.add(new ValueDoubt(judged.getKey(), doubt, asSeen)));
            }
        }
        // Where a value the law requires belongs: a doubt of a value that is not there (ADR 0062).
        RequiredValues.missing(read, normalised, amounts)
                .forEach(field -> found.add(new ValueDoubt(field, Doubt.REQUIRED_MISSING.name(), null)));
        // Rounded down, so the average shown is below the threshold exactly when it is marked as below: it only marks.
        var confidences = judgedValues.stream()
                .mapToInt(Judged::confidence)
                .filter(confidence -> confidence >= 0)
                .toArray();
        var average = java.util.Arrays.stream(confidences).sum() / confidences.length;
        var result = new LinkedHashMap<String, Object>();
        result.put("status", status(found, confirmed));
        result.put("average", average);
        result.put("thresholds", thresholds);
        result.put("arrivedOn", arrivedOn.toString());
        result.put("doubts", found);
        result.put(
                "confirmed",
                confirmed.stream()
                        .sorted(Comparator.comparing(ValueDoubt::field)
                                .thenComparing(ValueDoubt::doubt)
                                .thenComparing(ValueDoubt::value, Comparator.nullsFirst(Comparator.naturalOrder())))
                        .toList());
        result.putAll(assessed);
        if (amounts != null) {
            result.put("amounts", amounts);
        }
        return result;
    }

    /**
     * Whether an invoice needs action, by the doubts found and those confirmed (ADR 0062, ADR 0061): the one rule, for
     * a judgement and for its recording, which reads the confirmed doubts afresh. The thresholds only mark.
     */
    static InvoiceStatus status(List<ValueDoubt> found, Set<ValueDoubt> confirmed) {
        return open(found, confirmed).isEmpty() ? InvoiceStatus.ANALYSED : InvoiceStatus.ACTION_NEEDED;
    }

    /**
     * The stopping doubts found that no one confirmed for the value they are about, each once: what a continuation
     * confirms (ADR 0061, 0062).
     */
    static List<ValueDoubt> open(List<ValueDoubt> found, Set<ValueDoubt> confirmed) {
        return found.stream()
                .filter(doubt -> Doubts.stops(doubt.doubt()))
                .filter(doubt -> !confirmed.contains(doubt))
                .distinct()
                .toList();
    }

    /**
     * The values the law requires that the document does not show, by the fields where they belong, each once: among
     * the doubts found (ADR 0062); none in an output from before they were looked for.
     */
    static List<String> missing(List<ValueDoubt> found) {
        return found.stream()
                .filter(doubt -> doubt.doubt().equals(Doubt.REQUIRED_MISSING.name()))
                .map(ValueDoubt::field)
                .distinct()
                .toList();
    }

    /** Every doubt an assessment's output found, with its value; none in an output from before they were named. */
    static List<ValueDoubt> found(JsonNode assessed) {
        return assessed.path("doubts")
                .valueStream()
                .map(doubt -> new ValueDoubt(
                        doubt.get("field").asString(),
                        doubt.get("doubt").asString(),
                        doubt.path("value").isString() ? doubt.get("value").asString() : null))
                .toList();
    }

    /**
     * Call B's values judged (ADR 0050): each printed one by the model's confidence and what the normalisation found,
     * and every one, a computed one too, by the checks of the amounts against each other. Keyed by the value's path, as
     * {@code amounts.rates[0].tax}.
     */
    static Map<String, Object> amounts(
            JsonNode printed,
            JsonNode values,
            JsonNode places,
            JsonNode read,
            JsonNode normalised,
            Thresholds thresholds) {
        var findings = new ArrayList<>(AmountChecks.check(values, read, normalised, printed));
        findings.addAll(PositionNormalisation.check(values));
        var failed = AmountChecks.doubtsByField(findings);
        var judged = new LinkedHashMap<String, Map<String, Object>>();
        var printedValues = CallBValues.printed(printed);
        var paths = new java.util.LinkedHashSet<String>(printedValues.keySet());
        values.path("computed").propertyNames().forEach(paths::add);
        for (var path : paths) {
            var value = new LinkedHashMap<String, Object>();
            var doubts = new ArrayList<String>();
            var printedValue = printedValues.get(path);
            if (printedValue != null) {
                var confidence = printedValue.path("confidence");
                // As call A's: the schema's bounds are a wish to the model, not a promise.
                if (!confidence.isInt() || confidence.asInt() < 0 || confidence.asInt() > 100) {
                    throw new AmountNormalisation.NotAsCallBGivesIt(path + " has no confidence between 0 and 100");
                }
                value.put("confidence", confidence.asInt());
                doubts.addAll(belowMinimum(confidence.asInt(), thresholds));
                // As call A's values: printed and not found on the document is a doubt of its own. Not the supply's
                // description, which call B may sum up from the item lines' own words, nor a position's, which call C
                // joins from the lines it wraps over: neither need stand as one text.
                var joined = joined(path);
                switch (joined ? "" : places.path(path).path("status").asString("")) {
                    case "NOT_FOUND" -> doubts.add(Doubt.NOT_ON_THE_DOCUMENT.name());
                    case "NO_TEXT" -> doubts.add(Doubt.PAGE_WITHOUT_TEXT.name());
                    // Typed by a person (ADR 0045): not looked for on the document.
                    case ReadingCorrections.BY_A_PERSON -> {}
                    case "FOUND", "" -> {
                        if (!joined && !places.path(path).has("status")) {
                            // As for call A's values: a value locate gave no place for is not taken as found.
                            throw new NoPlace(path);
                        }
                    }
                    default -> throw new NoPlace(path);
                }
            }
            var asData = CallBValues.at(values, path);
            if (asData.path("doubt").isString()) {
                doubts.add(asData.get("doubt").asString());
            }
            doubts.addAll(failed.getOrDefault(path, List.of()));
            value.put("doubts", doubts);
            // A choice, such as the payment method, is its value as data.
            value.put(
                    "value",
                    value(
                            asData.isString() ? asData : asData.path("value"),
                            printedValue == null ? null : printedValue.get("text")));
            judged.put(path, value);
        }
        // A check on a list as a whole, such as the advances, marks no single value of it.
        failed.forEach((path, checks) -> judged.computeIfAbsent(path, any -> {
            var value = new LinkedHashMap<String, Object>();
            value.put("doubts", checks);
            return value;
        }));
        var result = new LinkedHashMap<String, Object>();
        result.put("values", judged);
        result.put("checks", findings);
        return result;
    }

    /**
     * A value as the assessment sees it, for a confirmation of its doubts (ADR 0061): as data where it can be read so,
     * else as printed; null for neither.
     */
    private static @Nullable String value(JsonNode asData, @Nullable JsonNode printed) {
        if (asData.isString()) {
            return asData.asString();
        }
        if (!asData.isMissingNode() && !asData.isNull()) {
            return asData.toString();
        }
        return printed != null && printed.isString() ? printed.asString() : null;
    }

    private static boolean joined(String path) {
        return path.equals("supply.description") || path.matches("positions\\[\\d+]\\.description");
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
        if (isNotPrinted(value)) {
            return null;
        }
        var confidence = confidence(value, group + "." + field);
        var doubts = belowMinimum(confidence, thresholds);
        switch (places.path(group).path(field).path("status").asString("")) {
            case "FOUND" -> {}
            // Typed by a person (ADR 0045): not looked for on the document.
            case ReadingCorrections.BY_A_PERSON -> {}
            case "NOT_FOUND" -> doubts.add(Doubt.NOT_ON_THE_DOCUMENT.name());
            // A scan: until such pages are read (#353), nothing shows that the value is printed.
            case "NO_TEXT" -> doubts.add(Doubt.PAGE_WITHOUT_TEXT.name());
            // The same outputs would give the same again: no use trying again.
            default -> throw new NoPlace(group + "." + field);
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
        // A period printed as one text is reported as its start alone, and the normalisation reads its end from
        // that: what is doubtful about the end is then a doubt about the value it was read from. A single day is its
        // own end (#402), with the start's doubt already said.
        var end = normalised.path(group).path("servicePeriodEnd").path("doubt");
        if (field.equals("servicePeriodStart")
                && end.isString()
                && isNotPrinted(read.get(group).get("servicePeriodEnd"))
                && !doubts.contains(end.asString())) {
            doubts.add(end.asString());
        }
        return new Judged(confidence, doubts);
    }

    // As the normalisation takes it: a value without text is not printed.
    static boolean isNotPrinted(@Nullable JsonNode value) {
        return value == null
                || value.isNull()
                || value.get("text").isNull()
                || Printed.plain(value.get("text").asString()).isEmpty();
    }

    private static List<String> belowMinimum(int confidence, Thresholds thresholds) {
        var doubts = new ArrayList<String>();
        if (confidence < thresholds.minimum()) {
            doubts.add(Doubt.LOW_CONFIDENCE.name());
        }
        return doubts;
    }

    private static int confidence(JsonNode value, String name) {
        var confidence = value.path("confidence");
        // The schema's bounds are a wish to the model, not a promise: one value of 950 would lift the average over
        // any threshold.
        if (!confidence.isInt() || confidence.asInt() < 0 || confidence.asInt() > 100) {
            throw new NotAsCallAGivesIt(name + " has no confidence between 0 and 100");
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

    /**
     * Why a value is doubtful, besides what the normalisation found; shown to the person who checks the invoice. Which
     * stops it, {@link Doubts} says.
     */
    enum Doubt {
        /** A value the law requires is not on the document (ADR 0062): it has no value, only its field. */
        REQUIRED_MISSING,
        /** The model's confidence is below the organization's minimum. */
        LOW_CONFIDENCE,
        /** Every page carries text, and none holds the value: the model misread it, or made it up. */
        NOT_ON_THE_DOCUMENT,
        /** The value may stand on a page that is a picture, where nothing can be found. */
        PAGE_WITHOUT_TEXT,
        /** An invoice date after the day the document arrived. */
        AFTER_THE_DOCUMENT_ARRIVED
    }

    /** The place of a printed value is missing in what locate gave. */
    static final class NoPlace extends NoUseTryingAgain {

        NoPlace(String field) {
            super("locate gave no place for " + field);
        }
    }
}
