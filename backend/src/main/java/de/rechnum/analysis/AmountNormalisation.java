package de.rechnum.analysis;

import de.rechnum.analysis.Normalised.Doubt;
import de.rechnum.analysis.StepDescription.Kind;
import de.rechnum.document.Documents;
import de.rechnum.tenancy.RowLevelSecurity;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.function.Supplier;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;

/**
 * Turns what call B read into data, and computes what the document leaves out (ADR 0050): the model reports amounts,
 * rates and dates as printed, and code reads them, by rules that give the same result every time. A value that cannot
 * be read as what it should be is doubtful, with the reason; nothing is guessed.
 *
 * <p>A computed value stands where a read one would, and {@code computed} names, for each, the rule and the values it
 * comes from, so a person sees how it came about and it follows when one of them is changed. Only values read without
 * doubt are computed with.
 */
@Component
class AmountNormalisation implements AnalysisStep {

    private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);

    private final Documents documents;
    private final RowLevelSecurity rowLevelSecurity;
    private final TransactionTemplate transaction;

    AmountNormalisation(Documents documents, RowLevelSecurity rowLevelSecurity, TransactionTemplate transaction) {
        this.documents = documents;
        this.rowLevelSecurity = rowLevelSecurity;
        this.transaction = transaction;
    }

    @Override
    public String id() {
        return "normaliseAmounts";
    }

    @Override
    public int version() {
        return 1;
    }

    @Override
    public StepDescription description() {
        return new StepDescription(
                Kind.CODE,
                "Reads call B's values as amounts, rates, currencies, dates and bank details, and computes what the"
                        + " document leaves out.",
                List.of("amounts", "normalise"),
                List.of(
                        "each value in rechnum's notation, amounts as exact decimals",
                        "why a value is doubtful, if it cannot be read as what it should be",
                        "computed values, such as the tax in a gross amount or a due date given in days, each with its"
                                + " rule and the values it comes from"));
    }

    @Override
    public Object run(StepContext context) {
        // The day of arrival only for days that count from receipt; a document's arrival never changes.
        Supplier<LocalDate> arrival = () -> transaction.execute(status -> rowLevelSecurity.inTenant(
                context.organizationId(),
                () -> Assessment.dayInGermany(documents
                        .arrivedAt(context.documentId())
                        // Deleted meanwhile, and its run with it: nothing of this attempt is kept.
                        .orElseThrow(() -> new IllegalStateException("The document of the run is gone")))));
        return normalise(context.output("amounts"), context.output("normalise"), arrival);
    }

    /**
     * @param normalised the output of call A's normalisation: the invoice date and the service date days count from
     * @param arrival the day the document arrived, in Germany, asked only when days count from receipt
     * @throws NotAsCallBGivesIt if the answer is not built as call B's schema says
     */
    static Map<String, Object> normalise(JsonNode read, JsonNode normalised, Supplier<LocalDate> arrival) {
        for (var group : List.of("amounts", "payment", "taxNotes", "supply")) {
            if (!read.path(group).isObject()) {
                throw new NotAsCallBGivesIt(group + " is no object");
            }
        }
        return new Reading(read, normalised, arrival).values();
    }

    /** One answer read: the values, and the computed ones with how. */
    private static final class Reading {

        private final JsonNode read;
        private final JsonNode normalised;
        private final Supplier<LocalDate> arrival;
        private final Map<String, Object> computed = new LinkedHashMap<>();

        Reading(JsonNode read, JsonNode normalised, Supplier<LocalDate> arrival) {
            this.read = read;
            this.normalised = normalised;
            this.arrival = arrival;
        }

        Map<String, Object> values() {
            var amounts = amounts(read.get("amounts"));
            var payment = payment(read.get("payment"), amounts);
            var taxNotes = new LinkedHashMap<String, @Nullable Normalised>();
            read.get("taxNotes").propertyNames().forEach(note -> taxNotes.put(note, text(read.get("taxNotes"), note)));
            var supply = new LinkedHashMap<String, @Nullable Normalised>();
            supply.put("description", text(read.get("supply"), "description"));
            var values = new LinkedHashMap<String, Object>();
            values.put("amounts", amounts);
            values.put("payment", payment);
            values.put("taxNotes", taxNotes);
            values.put("supply", supply);
            values.put("computed", computed);
            return values;
        }

        private Map<String, Object> amounts(JsonNode group) {
            var amounts = new LinkedHashMap<String, Object>();
            amounts.put("currency", currency(group));
            var rates = new ArrayList<Map<String, @Nullable Object>>();
            for (var printed : group.path("rates")) {
                var rate = new LinkedHashMap<String, @Nullable Object>();
                rate.put("rate", parse(printed, "rate", PrintedAmounts::rate));
                rate.put("net", parse(printed, "net", PrintedAmounts::amount));
                rate.put("tax", parse(printed, "tax", PrintedAmounts::amount));
                rate.put(
                        "itemLines",
                        printed.path("itemLines").isIntegralNumber()
                                ? printed.get("itemLines").asInt()
                                : null);
                rates.add(rate);
            }
            amounts.put("rates", rates);
            var net = parse(group, "net", PrintedAmounts::amount);
            var tax = parse(group, "tax", PrintedAmounts::amount);
            var gross = parse(group, "gross", PrintedAmounts::amount);
            var advances = new ArrayList<Map<String, @Nullable Normalised>>();
            for (var printed : group.path("advances")) {
                // Kept as the positive amounts taken off, whatever sign the document prints (ADR 0050).
                var advance = new LinkedHashMap<String, @Nullable Normalised>();
                advance.put("description", text(printed, "description"));
                for (var part : List.of("net", "tax", "gross")) {
                    advance.put(part, positive(parse(printed, part, PrintedAmounts::amount)));
                }
                advances.add(advance);
            }
            // A receipt prints the gross amount and the rate, the tax in it (§ 33 UStDV): computed from the two.
            if (rates.size() == 1
                    && tax == null
                    && net == null
                    && undoubted(gross) != null
                    && undoubted(rates.getFirst().get("rate")) != null
                    && rates.getFirst().get("tax") == null) {
                var rate = number(rates.getFirst().get("rate"));
                var inGross = number(gross).multiply(rate).divide(HUNDRED.add(rate), 2, RoundingMode.HALF_UP);
                tax = compute("amounts.tax", inGross, "TAX_IN_GROSS", "amounts.gross", "amounts.rates[0].rate");
                net = compute(
                        "amounts.net",
                        number(gross).subtract(inGross),
                        "TAX_IN_GROSS",
                        "amounts.gross",
                        "amounts.rates[0].rate");
                rates.getFirst()
                        .put(
                                "tax",
                                compute(
                                        "amounts.rates[0].tax",
                                        inGross,
                                        "TAX_IN_GROSS",
                                        "amounts.gross",
                                        "amounts.rates[0].rate"));
                rates.getFirst()
                        .put(
                                "net",
                                compute(
                                        "amounts.rates[0].net",
                                        number(gross).subtract(inGross),
                                        "TAX_IN_GROSS",
                                        "amounts.gross",
                                        "amounts.rates[0].rate"));
            }
            // A rate printed with its net amount but no tax: a rate of 0 %, or one whose tax is left to the total.
            for (var index = 0; index < rates.size(); index++) {
                var rate = rates.get(index);
                if (rate.get("tax") == null
                        && undoubted(rate.get("rate")) != null
                        && undoubted(rate.get("net")) != null) {
                    var path = "amounts.rates[" + index + "]";
                    rate.put(
                            "tax",
                            compute(
                                    path + ".tax",
                                    number(rate.get("net"))
                                            .multiply(number(rate.get("rate")))
                                            .divide(HUNDRED, 2, RoundingMode.HALF_UP),
                                    "TAX_OF_NET",
                                    path + ".net",
                                    path + ".rate"));
                }
            }
            if (tax == null
                    && !rates.isEmpty()
                    && rates.stream().allMatch(rate -> undoubted(rate.get("tax")) != null)) {
                tax = compute("amounts.tax", sum(rates, "tax"), "SUM_OF_RATES", "amounts.rates");
            }
            if (net == null
                    && !rates.isEmpty()
                    && rates.stream().allMatch(rate -> undoubted(rate.get("net")) != null)) {
                net = compute("amounts.net", sum(rates, "net"), "SUM_OF_RATES", "amounts.rates");
            }
            if (net == null && undoubted(gross) != null && undoubted(tax) != null) {
                net = compute(
                        "amounts.net",
                        number(gross).subtract(number(tax)),
                        "GROSS_LESS_TAX",
                        "amounts.gross",
                        "amounts.tax");
            }
            // Net and gross but no tax and no rate printed: what they imply, for the checks to judge (ADR 0050).
            if (rates.isEmpty()
                    && tax == null
                    && undoubted(net) != null
                    && undoubted(gross) != null
                    && number(net).signum() != 0) {
                var implied = number(gross).subtract(number(net));
                tax = compute("amounts.tax", implied, "GROSS_LESS_NET", "amounts.gross", "amounts.net");
                var rate = new LinkedHashMap<String, @Nullable Object>();
                rate.put(
                        "rate",
                        compute(
                                "amounts.rates[0].rate",
                                implied.multiply(HUNDRED)
                                        .divide(number(net), 2, RoundingMode.HALF_UP)
                                        .stripTrailingZeros(),
                                "IMPLIED_BY_NET_AND_GROSS",
                                "amounts.net",
                                "amounts.gross"));
                rate.put("net", net);
                rate.put("tax", tax);
                rate.put("itemLines", null);
                rates.add(rate);
            }
            amounts.put("net", net);
            amounts.put("tax", tax);
            amounts.put("gross", gross);
            amounts.put("advances", advances);
            var payable = parse(group, "payable", PrintedAmounts::amount);
            if (payable == null
                    && !advances.isEmpty()
                    && undoubted(gross) != null
                    && advances.stream().allMatch(advance -> advanceGross(advance) != null)) {
                var taken = advances.stream().map(Reading::advanceGross).reduce(BigDecimal.ZERO, BigDecimal::add);
                payable = compute(
                        "amounts.payable",
                        number(gross).subtract(taken),
                        "GROSS_LESS_ADVANCES",
                        "amounts.gross",
                        "amounts.advances");
            }
            amounts.put("payable", payable);
            return amounts;
        }

        // The currency as printed, or, where call B gave none, the sign the total is printed with.
        private @Nullable Normalised currency(JsonNode group) {
            var printed = parse(group, "currency", PrintedAmounts::currency);
            if (printed != null) {
                return printed;
            }
            var gross = printedText(group, "gross");
            var sign = gross == null ? null : PrintedAmounts.currencyOf(gross).orElse(null);
            if (sign == null) {
                return null;
            }
            var currency = PrintedAmounts.currency(sign);
            computed.put("amounts.currency", how("CURRENCY_OF_THE_TOTAL", "amounts.gross"));
            return currency;
        }

        private Map<String, Object> payment(JsonNode group, Map<String, Object> amounts) {
            var payment = new LinkedHashMap<String, Object>();
            var dueDays = parse(group, "dueDays", PrintedAmounts::days);
            var discountDays = parse(group, "discountDays", PrintedAmounts::days);
            var daysFrom = group.path("daysFrom").asString("NOT_PRINTED");
            var dueDate = parse(group, "dueDate", Reading::date);
            if (dueDate == null && undoubted(dueDays) != null) {
                dueDate = countedFrom(daysFrom, dueDays, "payment.dueDate", "payment.dueDays");
            }
            var discountRate = parse(group, "discountRate", PrintedAmounts::rate);
            var discountDate = parse(group, "discountDate", Reading::date);
            if (discountDate == null && undoubted(discountDays) != null) {
                discountDate = countedFrom(daysFrom, discountDays, "payment.discountDate", "payment.discountDays");
            }
            Normalised discountAmount = null;
            var total = undoubted((Normalised) amounts.get("payable")) != null
                    ? "amounts.payable"
                    : undoubted((Normalised) amounts.get("gross")) != null ? "amounts.gross" : null;
            if (undoubted(discountRate) != null && total != null) {
                var of = number((Normalised) amounts.get(total.substring("amounts.".length())));
                discountAmount = compute(
                        "payment.discountAmount",
                        of.multiply(number(discountRate)).divide(HUNDRED, 2, RoundingMode.HALF_UP),
                        "DISCOUNT_OF_TOTAL",
                        "payment.discountRate",
                        total);
            }
            payment.put("dueDate", dueDate);
            payment.put("dueDays", dueDays);
            payment.put("daysFrom", daysFrom);
            payment.put("discountRate", discountRate);
            payment.put("discountDate", discountDate);
            payment.put("discountDays", discountDays);
            payment.put("discountAmount", discountAmount);
            payment.put("method", group.path("method").path("value").asString("NOT_PRINTED"));
            payment.put("paid", group.path("paid").path("value").asString("OPEN"));
            payment.put("iban", parse(group, "iban", PrintedAmounts::iban));
            payment.put("bic", parse(group, "bic", PrintedAmounts::bic));
            payment.put("reference", text(group, "reference"));
            return payment;
        }

        // Days counted from what the document names: the invoice date, the day it arrived for receipt, or delivery.
        private @Nullable Normalised countedFrom(String daysFrom, Normalised days, String field, String daysField) {
            LocalDate start;
            String startField;
            switch (daysFrom) {
                case "RECEIPT" -> {
                    start = arrival.get();
                    startField = "document.arrivedOn";
                }
                case "DELIVERY" -> {
                    var service = normalised.path("service");
                    var day = service.path("date").isString() ? service.get("date") : service.path("to");
                    start = day.isString() ? LocalDate.parse(day.asString()) : null;
                    startField = "service";
                }
                default -> {
                    var invoiceDate = normalised.at("/identity/invoiceDate");
                    start = invoiceDate.path("doubt").isNull()
                                    && invoiceDate.path("value").isString()
                            ? LocalDate.parse(invoiceDate.get("value").asString())
                            : null;
                    startField = "identity.invoiceDate";
                }
            }
            if (start == null) {
                return null;
            }
            var day = Normalisation.date(start.plusDays(Long.parseLong(days.value())));
            computed.put(
                    field,
                    how(
                            "DAYS_FROM_" + (daysFrom.equals("NOT_PRINTED") ? "INVOICE_DATE" : daysFrom),
                            daysField,
                            startField));
            return day;
        }

        private Normalised compute(String field, BigDecimal value, String rule, String... from) {
            computed.put(field, how(rule, from));
            return Normalised.of(value.toPlainString());
        }

        private static Map<String, Object> how(String rule, String... from) {
            var how = new LinkedHashMap<String, Object>();
            how.put("rule", rule);
            how.put("from", List.of(from));
            return how;
        }

        private static @Nullable BigDecimal advanceGross(Map<String, @Nullable Normalised> advance) {
            if (undoubted(advance.get("gross")) != null) {
                return number(advance.get("gross"));
            }
            return undoubted(advance.get("net")) != null && undoubted(advance.get("tax")) != null
                    ? number(advance.get("net")).add(number(advance.get("tax")))
                    : null;
        }

        private static BigDecimal sum(List<Map<String, @Nullable Object>> rates, String part) {
            return rates.stream().map(rate -> number(rate.get(part))).reduce(BigDecimal.ZERO, BigDecimal::add);
        }

        private static @Nullable Normalised positive(@Nullable Normalised amount) {
            return amount == null || amount.value() == null
                    ? amount
                    : new Normalised(new BigDecimal(amount.value()).abs().toPlainString(), amount.doubt());
        }

        private static Normalised date(String printed) {
            return PrintedDates.day(printed)
                    .map(Normalisation::date)
                    .orElse(Normalised.doubtful(null, Doubt.NOT_A_DATE));
        }

        private static @Nullable Normalised parse(JsonNode group, String field, Function<String, Normalised> reader) {
            var printed = printedText(group, field);
            return printed == null ? null : reader.apply(printed);
        }

        private static @Nullable Normalised text(JsonNode group, String field) {
            var printed = printedText(group, field);
            return printed == null ? null : PrintedAddresses.text(printed);
        }

        private static @Nullable String printedText(JsonNode group, String field) {
            var value = group.get(field);
            if (value == null || !value.isObject()) {
                return null;
            }
            var text = value.get("text");
            return text == null || !text.isString() || text.asString().isBlank() ? null : text.asString();
        }

        private static @Nullable String undoubted(@Nullable Object value) {
            return value instanceof Normalised normalised && normalised.doubt() == null ? normalised.value() : null;
        }

        private static BigDecimal number(@Nullable Object value) {
            return new BigDecimal(((Normalised) value).value());
        }
    }

    /** The output of call B is not built as its schema says. */
    static final class NotAsCallBGivesIt extends NoUseTryingAgain {

        NotAsCallBGivesIt(String what) {
            super("The output of amounts is not built as call B's schema says: " + what);
        }
    }
}
