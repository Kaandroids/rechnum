package de.rechnum.analysis;

import de.rechnum.analysis.Normalised.Doubt;
import de.rechnum.analysis.StepDescription.Kind;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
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

    // How each field is read. A field that is not here is a text: cleaned of spaces, otherwise as printed.
    private static final Map<String, Function<String, Normalised>> READERS = Map.ofEntries(
            Map.entry("invoiceDate", Normalisation::day),
            Map.entry("deliveryDate", Normalisation::day),
            Map.entry("vatId", TaxIds::vatId),
            Map.entry("taxNumber", TaxIds::taxNumber),
            Map.entry("street", PrintedAddresses::street),
            Map.entry("postcode", PrintedAddresses::postcode),
            Map.entry("country", PrintedAddresses::country));

    @Override
    public String id() {
        return "normalise";
    }

    @Override
    public int version() {
        return 1;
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

    static Map<String, Object> normalise(JsonNode read) {
        var normalised = new LinkedHashMap<String, Object>();
        var identity = fields(read.get("identity"));
        period(read.get("identity"), identity);
        normalised.put("identity", identity);
        normalised.put("sender", fields(read.get("sender")));
        normalised.put("recipient", fields(read.get("recipient")));
        normalised.put("service", service(read.get("identity"), identity));
        return normalised;
    }

    private static Map<String, @Nullable Normalised> fields(JsonNode group) {
        var fields = new LinkedHashMap<String, @Nullable Normalised>();
        for (var name : group.propertyNames()) {
            var printed = printed(group, name);
            fields.put(
                    name,
                    printed == null
                            ? null
                            : READERS.getOrDefault(name, PrintedAddresses::text).apply(printed));
        }
        return fields;
    }

    /**
     * The period of the service. Printed as two days, as one text holding both, or as a month, which stands for its
     * first to its last day.
     */
    private static void period(JsonNode identity, Map<String, @Nullable Normalised> fields) {
        var start = printed(identity, "servicePeriodStart");
        var end = printed(identity, "servicePeriodEnd");
        LocalDate from = null;
        LocalDate to = null;
        if (start != null) {
            from = PrintedDates.day(start).orElse(null);
            if (from == null && end == null) {
                var month = PrintedDates.wholeMonth(start);
                var both = PrintedDates.period(start);
                if (month.isPresent()) {
                    from = month.get().atDay(1);
                    to = month.get().atEndOfMonth();
                } else if (both.isPresent()) {
                    from = both.get()[0];
                    to = both.get()[1];
                }
            }
            fields.put("servicePeriodStart", from == null ? Normalised.doubtful(null, Doubt.NOT_A_DATE) : date(from));
        }
        if (end != null) {
            to = PrintedDates.day(end).orElse(null);
            fields.put("servicePeriodEnd", to == null ? Normalised.doubtful(null, Doubt.NOT_A_DATE) : date(to));
        } else if (to != null) {
            fields.put("servicePeriodEnd", date(to));
        }
        if (from != null && to != null && to.isBefore(from)) {
            fields.put("servicePeriodEnd", Normalised.doubtful(to.toString(), Doubt.PERIOD_ENDS_BEFORE_IT_STARTS));
        }
    }

    /**
     * When the service was provided, which an invoice has to say (§ 14 Abs. 4 Nr. 6 UStG), by the first rule that
     * applies. The rule is named, so a person sees why a date stands there that is printed nowhere as such.
     */
    private static Map<String, @Nullable String> service(JsonNode identity, Map<String, @Nullable Normalised> fields) {
        var service = new LinkedHashMap<String, @Nullable String>();
        var delivery = undoubted(fields.get("deliveryDate"));
        var from = undoubted(fields.get("servicePeriodStart"));
        var to = undoubted(fields.get("servicePeriodEnd"));
        var invoiceDate = undoubted(fields.get("invoiceDate"));
        String rule = null;
        String date = null;
        if (delivery != null) {
            date = delivery;
            rule = "DELIVERY_DATE";
        } else if (from != null && to != null) {
            rule = "PERIOD";
        } else if (printed(identity, "serviceDateNote") != null && invoiceDate != null) {
            // The document itself says that the service date is the invoice's date; the model only reports the note.
            date = invoiceDate;
            rule = "NOTE_SAYS_INVOICE_DATE";
        }
        service.put("date", date);
        service.put("from", "PERIOD".equals(rule) ? from : null);
        service.put("to", "PERIOD".equals(rule) ? to : null);
        service.put("rule", rule);
        return service;
    }

    private static Normalised day(String printed) {
        return PrintedDates.day(printed).map(Normalisation::date).orElse(Normalised.doubtful(null, Doubt.NOT_A_DATE));
    }

    private static Normalised date(LocalDate date) {
        return Normalised.of(date.toString());
    }

    private static @Nullable String undoubted(@Nullable Normalised value) {
        return value == null || value.doubt() != null ? null : value.value();
    }

    /** The printed text of a field, or null if call A found it not printed. */
    private static @Nullable String printed(JsonNode group, String field) {
        var value = group.get(field);
        return value == null
                        || value.isNull()
                        || value.get("text").isNull()
                        || value.get("text").asString().isBlank()
                ? null
                : value.get("text").asString();
    }
}
