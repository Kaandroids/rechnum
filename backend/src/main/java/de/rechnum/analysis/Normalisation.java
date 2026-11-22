package de.rechnum.analysis;

import de.rechnum.analysis.Normalised.Doubt;
import de.rechnum.analysis.StepDescription.Kind;
import java.time.Clock;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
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

    // A date before this year or more than this many years ahead is a mistyped or misread one: "16.11.99" read as
    // 2099, a 2206 for 2026. Documents older than this are not taken in.
    private static final int EARLIEST_YEAR = 1990;
    private static final int YEARS_AHEAD = 5;

    private final Clock clock;

    Normalisation(Clock clock) {
        this.clock = clock;
    }

    @Override
    public String id() {
        return "normalise";
    }

    // 2: more printed forms are read, and a printed service date in doubt is no longer replaced by a later rule.
    @Override
    public int version() {
        return 2;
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
        try {
            return normalise(context.output("read"));
        } catch (NullPointerException | ClassCastException | IllegalArgumentException e) {
            // Not an answer as call A's schema builds it. The same input gives the same failure: not tried again.
            throw new NotAsCallAGivesIt(e);
        }
    }

    Map<String, Object> normalise(JsonNode read) {
        var normalised = new LinkedHashMap<String, Object>();
        var identity = fields(read.get("identity"));
        period(read.get("identity"), identity);
        normalised.put("identity", identity);
        normalised.put("sender", sender(read.get("sender")));
        normalised.put("recipient", fields(read.get("recipient")));
        normalised.put("service", service(read.get("identity"), identity));
        return normalised;
    }

    private Map<String, @Nullable Normalised> fields(JsonNode group) {
        var fields = new LinkedHashMap<String, @Nullable Normalised>();
        for (var name : group.propertyNames()) {
            var printed = printed(group, name);
            fields.put(name, printed == null ? null : read(name, printed));
        }
        return fields;
    }

    // How each field is read. A field that is not named here is a text: cleaned of spare spaces, otherwise as printed.
    private Normalised read(String field, String printed) {
        return switch (field) {
            case "invoiceDate", "deliveryDate" ->
                PrintedDates.day(printed).map(this::date).orElse(Normalised.doubtful(null, Doubt.NOT_A_DATE));
            case "vatId" -> TaxIds.vatId(printed);
            case "taxNumber" -> TaxIds.taxNumber(printed);
            case "street" -> PrintedAddresses.street(printed);
            case "postcode" -> PrintedAddresses.postcode(printed);
            case "country" -> PrintedAddresses.country(printed);
            default -> PrintedAddresses.text(printed);
        };
    }

    // Other countries build their tax numbers in other ways: only a sender that is German, or whose country nothing
    // on the document tells, is held to the German build.
    private Map<String, @Nullable Normalised> sender(JsonNode group) {
        var sender = fields(group);
        var country = sender.get("country");
        var vatId = sender.get("vatId");
        var abroad = country != null && country.value() != null
                ? !country.value().equals("DE")
                : vatId != null && vatId.value() != null && !vatId.value().startsWith("DE");
        var taxNumber = printed(group, "taxNumber");
        if (abroad && taxNumber != null) {
            sender.put("taxNumber", PrintedAddresses.text(taxNumber));
        }
        return sender;
    }

    /**
     * The period of the service: printed as its first and its last day or month, as one text holding both, or as one
     * month, which stands for its first to its last day.
     */
    private void period(JsonNode identity, Map<String, @Nullable Normalised> fields) {
        var start = printed(identity, "servicePeriodStart");
        var end = printed(identity, "servicePeriodEnd");
        if (start == null && end == null) {
            return;
        }
        Optional<LocalDate> from;
        Optional<LocalDate> to;
        if (start != null && end != null) {
            var both = PrintedDates.period(start, end);
            from = both.map(days -> days[0]).or(() -> first(start));
            to = both.map(days -> days[1]).or(() -> last(end));
        } else if (start != null) {
            var both = PrintedDates.day(start)
                    .map(day -> new LocalDate[] {day, null})
                    .or(() -> PrintedDates.wholeMonth(start)
                            .map(month -> new LocalDate[] {month.atDay(1), month.atEndOfMonth()}))
                    .or(() -> PrintedDates.period(start));
            from = both.map(days -> days[0]);
            to = both.map(days -> days[1]);
        } else {
            from = Optional.empty();
            to = last(end);
        }
        if (start != null) {
            fields.put("servicePeriodStart", from.map(this::date).orElse(Normalised.doubtful(null, Doubt.NOT_A_DATE)));
        }
        if (end != null || to.isPresent()) {
            fields.put("servicePeriodEnd", to.map(this::date).orElse(Normalised.doubtful(null, Doubt.NOT_A_DATE)));
        }
        if (from.isPresent() && to.isPresent() && to.get().isBefore(from.get())) {
            fields.put(
                    "servicePeriodEnd", Normalised.doubtful(to.get().toString(), Doubt.PERIOD_ENDS_BEFORE_IT_STARTS));
        }
    }

    private static Optional<LocalDate> first(String printed) {
        return PrintedDates.day(printed)
                .or(() -> PrintedDates.wholeMonth(printed).map(month -> month.atDay(1)));
    }

    private static Optional<LocalDate> last(String printed) {
        return PrintedDates.day(printed)
                .or(() -> PrintedDates.wholeMonth(printed).map(YearMonth::atEndOfMonth));
    }

    /**
     * When the service was provided, which an invoice has to say (§ 14 Abs. 4 Nr. 6 UStG), by the first rule whose
     * value is printed. The rule is named, so a person sees why a date stands there that is printed nowhere as such. A
     * printed value that is in doubt gives no service date, and no rule after it applies either: the document says when
     * the service was, it only could not be read.
     */
    private static Map<String, @Nullable String> service(JsonNode identity, Map<String, @Nullable Normalised> fields) {
        String date = null;
        String from = null;
        String to = null;
        String rule = null;
        if (fields.get("deliveryDate") != null) {
            date = undoubted(fields.get("deliveryDate"));
            rule = date == null ? null : "DELIVERY_DATE";
        } else if (fields.get("servicePeriodStart") != null || fields.get("servicePeriodEnd") != null) {
            from = undoubted(fields.get("servicePeriodStart"));
            to = undoubted(fields.get("servicePeriodEnd"));
            if (from == null || to == null) {
                from = null;
                to = null;
            } else {
                rule = "PERIOD";
            }
        } else if (printed(identity, "serviceDateNote") != null) {
            // The document itself says that the service date is the invoice's date; the model only reports the note.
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

    private Normalised date(LocalDate date) {
        var thisYear = LocalDate.now(clock).getYear();
        return date.getYear() < EARLIEST_YEAR || date.getYear() > thisYear + YEARS_AHEAD
                ? Normalised.doubtful(date.toString(), Doubt.IMPLAUSIBLE_DATE)
                : Normalised.of(date.toString());
    }

    private static @Nullable String undoubted(@Nullable Normalised value) {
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

        NotAsCallAGivesIt(RuntimeException cause) {
            super("The output of read is not built as call A's schema says", cause);
        }
    }
}
