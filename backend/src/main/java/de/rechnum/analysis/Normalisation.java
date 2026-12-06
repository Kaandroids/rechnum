package de.rechnum.analysis;

import de.rechnum.analysis.Normalised.Doubt;
import de.rechnum.analysis.StepDescription.Kind;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/**
 * Turns what call A read into data (ADR 0039): the model reports values as printed, and code reads them as dates,
 * numbers and countries, by rules that give the same result every time and cost nothing. A value that cannot be read as
 * what it should be is marked doubtful, with the reason; nothing is guessed.
 *
 * <p>The output has, for each field call A returned, its value in rechnum's notation and its doubt, and under
 * {@code service} when the service was provided, with the rule that said so.
 */
@Component
class Normalisation implements AnalysisStep {

    // A year outside these is a mistyped or misread one, such as a 2206 for 2026 or a 0026. Fixed years, not ones
    // counted from today: the step gives the same output for the same input whenever it runs. Whether a date fits
    // the day a document arrived is judged by the assessment.
    private static final int EARLIEST_YEAR = 1990;
    private static final int LATEST_YEAR = 2099;

    @Override
    public String id() {
        return "normalise";
    }

    // 2: more printed forms are read, and a printed service date in doubt is no longer replaced by a later rule.
    // 3: one day under a period's label is a period of that day (#402).
    @Override
    public int version() {
        return 3;
    }

    @Override
    public StepDescription description() {
        return new StepDescription(
                Kind.CODE,
                "Reads the printed values as dates, tax ids and countries, and applies the rules for the service date.",
                List.of("read"),
                List.of(
                        "each value in rechnum's notation",
                        "why a value is doubtful, if it cannot be read as what it should be",
                        "when the service was provided, and the rule that said so"));
    }

    @Override
    public Object run(StepContext context) {
        return normalise(context.output("read"));
    }

    /**
     * @throws NotAsCallAGivesIt if the answer is not built as call A's schema says; the same input fails the same way,
     *     so the step is not tried again
     */
    static Map<String, Object> normalise(JsonNode read) {
        requireShape(read);
        var normalised = new LinkedHashMap<String, Object>();
        var identity = fields(read.get("identity"));
        period(read.get("identity"), identity);
        normalised.put("identity", identity);
        normalised.put("sender", sender(read.get("sender")));
        normalised.put("recipient", fields(read.get("recipient")));
        normalised.put("service", service(read.get("identity"), identity));
        return normalised;
    }

    /** @throws NotAsCallAGivesIt if the answer is not built as call A's schema says */
    static void requireShape(JsonNode read) {
        for (var group : List.of("identity", "sender", "recipient")) {
            requireGroup(read, group);
        }
    }

    // A group is an object, and each of its fields is null or an object whose text is a string or null.
    private static void requireGroup(JsonNode read, String name) {
        var group = read.get(name);
        if (group == null || !group.isObject()) {
            throw new NotAsCallAGivesIt(name + " is no object");
        }
        for (var field : group.propertyNames()) {
            var value = group.get(field);
            if (value.isNull()) {
                continue;
            }
            var text = value.isObject() ? value.get("text") : null;
            if (text == null || !(text.isNull() || text.isString())) {
                throw new NotAsCallAGivesIt(name + "." + field + " is no printed value");
            }
        }
    }

    private static Map<String, @Nullable Normalised> fields(JsonNode group) {
        var fields = new LinkedHashMap<String, @Nullable Normalised>();
        for (var name : group.propertyNames()) {
            var printed = printed(group, name);
            fields.put(name, printed == null ? null : read(name, printed));
        }
        return fields;
    }

    // How each field is read. A field that is not named here is a text: cleaned of spare spaces, otherwise as printed.
    private static Normalised read(String field, String printed) {
        return switch (field) {
            case "invoiceDate", "deliveryDate" -> day(printed);
            case "vatId" -> TaxIds.vatId(printed);
            case "taxNumber" -> TaxIds.taxNumber(printed);
            case "street" -> PrintedAddresses.street(printed);
            case "postcode" -> PrintedAddresses.postcode(printed);
            case "country" -> PrintedAddresses.country(printed);
            default -> PrintedAddresses.text(printed);
        };
    }

    // Other countries build their tax numbers in other ways: only a sender that is German, or of whom nothing on
    // the document tells the country, is held to the German build. A VAT id that could not be read tells nothing.
    private static Map<String, @Nullable Normalised> sender(JsonNode group) {
        var sender = fields(group);
        var taxNumber = printed(group, "taxNumber");
        if (abroad(sender.get("country"), sender.get("vatId")) && taxNumber != null) {
            sender.put("taxNumber", PrintedAddresses.text(taxNumber));
        }
        return sender;
    }

    /**
     * Whether the sender is abroad, as far as the document tells: by its country, or else by the country its VAT id
     * names. A VAT id that could not be read tells nothing; nothing that tells is taken as Germany.
     */
    static boolean abroad(@Nullable Normalised country, @Nullable Normalised vatId) {
        var named = undoubted(country);
        if (named != null) {
            return !named.equals("DE");
        }
        var vatIdTellsItsCountry =
                vatId != null && (vatId.doubt() == null || vatId.doubt() == Doubt.VAT_ID_OF_UNKNOWN_COUNTRY);
        return vatIdTellsItsCountry && !vatId.value().startsWith("DE");
    }

    /**
     * The period of the service: printed as its first and its last day or month, as one text holding both, as one
     * month, which stands for its first to its last day, or as one day, which stands for that day alone.
     */
    private static void period(JsonNode identity, Map<String, @Nullable Normalised> fields) {
        var start = printed(identity, "servicePeriodStart");
        var end = printed(identity, "servicePeriodEnd");
        if (start == null && end == null) {
            return;
        }
        LocalDate from;
        LocalDate to;
        if (start != null && end != null) {
            var both = PrintedDates.period(start, end);
            from = both.map(days -> days[0])
                    .or(() -> PrintedDates.firstDay(start))
                    .orElse(null);
            to = both.map(days -> days[1]).or(() -> PrintedDates.lastDay(end)).orElse(null);
        } else if (end != null) {
            from = null;
            to = PrintedDates.lastDay(end).orElse(null);
        } else if (PrintedDates.day(start).isPresent()) {
            // One day under a period's label, as "Leistungszeitraum 17.11.2026", is a period of that day (#402).
            from = PrintedDates.day(start).get();
            to = from;
        } else {
            var both = PrintedDates.wholeMonth(start)
                    .map(month -> new LocalDate[] {month.atDay(1), month.atEndOfMonth()})
                    .or(() -> PrintedDates.period(start));
            from = both.map(days -> days[0]).orElse(null);
            to = both.map(days -> days[1]).orElse(null);
        }
        if (start != null) {
            fields.put("servicePeriodStart", from == null ? Normalised.doubtful(null, Doubt.NOT_A_DATE) : date(from));
        }
        if (end != null || to != null) {
            fields.put("servicePeriodEnd", to == null ? Normalised.doubtful(null, Doubt.NOT_A_DATE) : date(to));
        }
        if (from != null && to != null && to.isBefore(from)) {
            fields.put("servicePeriodEnd", Normalised.doubtful(to.toString(), Doubt.PERIOD_ENDS_BEFORE_IT_STARTS));
        }
    }

    /**
     * When the service was provided, which an invoice has to say (§ 14 Abs. 4 Nr. 6 UStG), by the first rule that
     * applies. The rule is named, so a person sees why a date stands there that is printed nowhere as such.
     *
     * <ol>
     *   <li>A delivery or service date that is printed and read.
     *   <li>A period that is printed and read.
     *   <li>The document's own sentence that the service date is the invoice's date. Only if no date or period is
     *       printed at all: where one is printed and could not be read, the document says when the service was, and the
     *       sentence, often a standing line at the foot of the page, must not put another day there.
     * </ol>
     */
    private static Map<String, @Nullable String> service(JsonNode identity, Map<String, @Nullable Normalised> fields) {
        var delivery = undoubted(fields.get("deliveryDate"));
        var periodFrom = undoubted(fields.get("servicePeriodStart"));
        var periodTo = undoubted(fields.get("servicePeriodEnd"));
        var somethingPrinted = fields.get("deliveryDate") != null
                || fields.get("servicePeriodStart") != null
                || fields.get("servicePeriodEnd") != null;
        String date = null;
        String from = null;
        String to = null;
        String rule = null;
        if (delivery != null) {
            date = delivery;
            rule = "DELIVERY_DATE";
        } else if (periodFrom != null && periodTo != null) {
            from = periodFrom;
            to = periodTo;
            rule = "PERIOD";
        } else if (!somethingPrinted && printed(identity, "serviceDateNote") != null) {
            // The model only reports the note; this rule draws the conclusion.
            date = undoubted(fields.get("invoiceDate"));
            rule = date == null ? null : "NOTE_SAYS_INVOICE_DATE";
        }
        var service = new LinkedHashMap<String, @Nullable String>();
        service.put("date", date);
        service.put("from", from);
        service.put("to", to);
        service.put("rule", rule);
        return service;
    }

    /** A printed day as a date, doubtful when it is none or its year cannot be right; call B's dates too. */
    static Normalised day(String printed) {
        return PrintedDates.day(printed).map(Normalisation::date).orElse(Normalised.doubtful(null, Doubt.NOT_A_DATE));
    }

    static Normalised date(LocalDate date) {
        return date.getYear() < EARLIEST_YEAR || date.getYear() > LATEST_YEAR
                ? Normalised.doubtful(date.toString(), Doubt.IMPLAUSIBLE_DATE)
                : Normalised.of(date.toString());
    }

    static @Nullable String undoubted(@Nullable Normalised value) {
        return value == null || value.doubt() != null ? null : value.value();
    }

    /** The printed text of a field, or null if call A found it not printed. */
    private static @Nullable String printed(JsonNode group, String field) {
        var value = group.get(field);
        if (value == null || value.isNull()) {
            return null;
        }
        var text = value.get("text");
        return text.isNull() || text.asString().isBlank() ? null : text.asString();
    }

    /** The output of call A is not built as its schema says. */
    static final class NotAsCallAGivesIt extends NoUseTryingAgain {

        NotAsCallAGivesIt(String what) {
            super("The output of read is not built as call A's schema says: " + what);
        }
    }
}
