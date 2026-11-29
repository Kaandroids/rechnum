package de.rechnum.analysis;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.JsonNode;

/**
 * Checks call B's values against each other (ADR 0050): a value that does not fit the others is most often read wrong.
 * These are checks of the reading, not of the law: a failed one marks the values it compared as doubtful, with what it
 * found, and code never picks which of them is wrong. A check that needs a value the document does not print, or one
 * that is doubtful already, is left out.
 */
final class AmountChecks {

    private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);
    private static final BigDecimal CENT = new BigDecimal("0.01");
    private static final BigDecimal HALF_A_CENT = new BigDecimal("0.005");

    // The rates German VAT has had since 1998, the 5 % of the second half of 2020 among them, and the flat rates of
    // § 24 UStG for farmers and foresters over the years. A sender abroad charges its own country's rates.
    private static final Set<BigDecimal> GERMAN_RATES = Set.of(
            new BigDecimal("0"),
            new BigDecimal("5"),
            new BigDecimal("5.5"),
            new BigDecimal("7"),
            new BigDecimal("7.8"),
            new BigDecimal("8.4"),
            new BigDecimal("9"),
            new BigDecimal("9.5"),
            new BigDecimal("10.7"),
            new BigDecimal("16"),
            new BigDecimal("19"));

    // The kinds whose totals may be negative: a correction, and a credit note.
    private static final Set<String> NEGATIVE_KINDS = Set.of("RECHNUNGSKORREKTUR", "GUTSCHRIFT");

    private AmountChecks() {}

    /**
     * Why a check failed; shown to the person who checks the invoice, with what it found. Which stops it,
     * {@link de.rechnum.invoice.Doubts} says.
     */
    enum Failed {
        /** A rate's net amount times the rate is not its tax, beyond rounding. */
        RATE_AND_TAX_DO_NOT_FIT,
        /** The rates' net amounts or taxes do not add up to the totals. */
        RATES_DO_NOT_ADD_UP,
        /** Net plus tax is not the gross amount, beyond rounding. */
        NET_AND_TAX_ARE_NOT_GROSS,
        /** The gross amount less the advance payments is not the amount payable. */
        ADVANCES_DO_NOT_ADD_UP,
        /** The amounts are printed in more than one currency. */
        SEVERAL_CURRENCIES,
        /** Negative totals on a document that is neither a correction nor a credit note. */
        NEGATIVE_ON_AN_INVOICE,
        /** A rate German VAT has not had since 1998, on a sender in Germany. */
        UNKNOWN_RATE,
        /** A due date before the invoice's own date. */
        DUE_BEFORE_THE_INVOICE_DATE,
        /** A cash discount date after the due date. */
        DISCOUNT_AFTER_THE_DUE_DATE,
        /** The positions' amounts do not add up to the invoice's amounts for their rate (ADR 0052). */
        POSITIONS_DO_NOT_ADD_UP,
        /** The document prints more positions than were read (ADR 0052). */
        POSITIONS_CUT_OFF,
        /** A position has no amount, printed or computable: the positions' sum cannot be checked (ADR 0052). */
        POSITION_WITHOUT_AMOUNT
    }

    /**
     * A check that failed.
     *
     * @param fields the values it compared, as {@code amounts.gross} or {@code amounts.rates[0].tax}; each is doubtful
     * @param expected what the other values make of it, such as the sum of net and tax; null where nothing is computed
     * @param found what the document prints instead
     */
    record Finding(
            Failed check,
            List<String> fields,
            @Nullable String expected,
            @Nullable String found) {}

    /**
     * @param values the output of call B's normalisation
     * @param read call A's answer: the kind of document
     * @param normalised call A's normalisation: the invoice date and the sender's country
     * @param printed call B's answer: the currency each amount is printed with
     */
    static List<Finding> check(JsonNode values, JsonNode read, JsonNode normalised, JsonNode printed) {
        var findings = new ArrayList<Finding>();
        var amounts = values.path("amounts");
        var rates = amounts.path("rates");
        var tolerance = BigDecimal.ZERO;
        for (var index = 0; index < rates.size(); index++) {
            var rate = rates.get(index);
            var lines = rate.path("itemLines").isIntegralNumber()
                    ? rate.get("itemLines").asInt()
                    : 0;
            // One cent for the rate, and half a cent for each of its lines where the document rounds each line.
            var ofThisRate = CENT.add(HALF_A_CENT.multiply(BigDecimal.valueOf(lines)));
            tolerance = tolerance.add(ofThisRate);
            var percent = number(rate.path("rate"));
            var net = number(rate.path("net"));
            var tax = number(rate.path("tax"));
            var path = "amounts.rates[" + index + "]";
            if (percent != null && net != null && tax != null) {
                var expected = net.multiply(percent).divide(HUNDRED, 2, RoundingMode.HALF_UP);
                if (expected.subtract(tax).abs().compareTo(ofThisRate) > 0) {
                    findings.add(new Finding(
                            Failed.RATE_AND_TAX_DO_NOT_FIT,
                            List.of(path + ".rate", path + ".net", path + ".tax"),
                            expected.toPlainString(),
                            tax.toPlainString()));
                }
            }
            var implied = "IMPLIED_BY_NET_AND_GROSS"
                    .equals(values.path("computed")
                            .path(path + ".rate")
                            .path("rule")
                            .asString(""));
            if (percent != null
                    && inGermany(normalised)
                    && !(implied
                            ? fitsAGermanRate(net, tax, ofThisRate)
                            : GERMAN_RATES.contains(percent.stripTrailingZeros()))) {
                findings.add(new Finding(Failed.UNKNOWN_RATE, List.of(path + ".rate"), null, percent.toPlainString()));
            }
        }
        var net = number(amounts.path("net"));
        var tax = number(amounts.path("tax"));
        var gross = number(amounts.path("gross"));
        addsUp(rates, "net", net, "amounts.net", findings);
        addsUp(rates, "tax", tax, "amounts.tax", findings);
        if (net != null && tax != null && gross != null) {
            var expected = net.add(tax);
            if (expected.subtract(gross).abs().compareTo(tolerance.max(CENT)) > 0) {
                findings.add(new Finding(
                        Failed.NET_AND_TAX_ARE_NOT_GROSS,
                        List.of("amounts.net", "amounts.tax", "amounts.gross"),
                        expected.toPlainString(),
                        gross.toPlainString()));
            }
        }
        var payable = number(amounts.path("payable"));
        var advances = amounts.path("advances");
        if (gross != null && payable != null && !advances.isEmpty()) {
            var taken = BigDecimal.ZERO;
            for (var advance : advances) {
                var advanceGross = number(advance.path("gross"));
                var advanceNet = number(advance.path("net"));
                var advanceTax = number(advance.path("tax"));
                if (advanceGross == null && (advanceNet == null || advanceTax == null)) {
                    taken = null;
                    break;
                }
                taken = taken.add(advanceGross != null ? advanceGross : advanceNet.add(advanceTax));
            }
            if (taken != null && gross.subtract(taken).subtract(payable).abs().compareTo(CENT) > 0) {
                findings.add(new Finding(
                        Failed.ADVANCES_DO_NOT_ADD_UP,
                        List.of("amounts.gross", "amounts.advances", "amounts.payable"),
                        gross.subtract(taken).toPlainString(),
                        payable.toPlainString()));
            }
        }
        currencies(printed, findings);
        var kind = read.at("/document/kind/value").asString("");
        if (!NEGATIVE_KINDS.contains(kind)) {
            var negative = new ArrayList<String>();
            var found = new ArrayList<String>();
            for (var total : List.of("net", "tax", "gross", "payable")) {
                var value = number(amounts.path(total));
                if (value != null && value.signum() < 0) {
                    negative.add("amounts." + total);
                    found.add(value.toPlainString());
                }
            }
            if (!negative.isEmpty()) {
                findings.add(new Finding(Failed.NEGATIVE_ON_AN_INVOICE, negative, null, String.join(", ", found)));
            }
        }
        dates(values.path("payment"), normalised, findings);
        return findings;
    }

    // Net and gross imply a rate rounded to the cent: a German one gives the same tax within rounding.
    private static boolean fitsAGermanRate(@Nullable BigDecimal net, @Nullable BigDecimal tax, BigDecimal tolerance) {
        return net == null
                || tax == null
                || GERMAN_RATES.stream()
                        .anyMatch(rate -> net.multiply(rate)
                                        .divide(HUNDRED, 2, RoundingMode.HALF_UP)
                                        .subtract(tax)
                                        .abs()
                                        .compareTo(tolerance)
                                <= 0);
    }

    // The rates' parts add up to the total, where every rate has the part, one rate too: one cent for each rate.
    private static void addsUp(
            JsonNode rates, String part, @Nullable BigDecimal total, String field, List<Finding> findings) {
        // A rate with nothing in it, as one a person emptied or left out among the rates they gave, is no rate.
        var given = rates.valueStream()
                .filter(rate -> List.of("rate", "net", "tax").stream()
                        .anyMatch(name -> rate.path(name).isObject()))
                .toList();
        if (total == null || given.isEmpty()) {
            return;
        }
        var sum = BigDecimal.ZERO;
        for (var rate : given) {
            var value = number(rate.path(part));
            if (value == null) {
                return;
            }
            sum = sum.add(value);
        }
        if (sum.subtract(total).abs().compareTo(CENT.multiply(BigDecimal.valueOf(given.size()))) > 0) {
            findings.add(new Finding(
                    Failed.RATES_DO_NOT_ADD_UP,
                    List.of(field, "amounts.rates"),
                    sum.toPlainString(),
                    total.toPlainString()));
        }
    }

    // Each amount as printed carries its own sign or code, or none: two different ones mean a misread.
    private static void currencies(JsonNode printed, List<Finding> findings) {
        var signs = new LinkedHashMap<String, String>();
        var amounts = printed.path("amounts");
        var currency = amounts.path("currency").path("text");
        if (currency.isString()) {
            signs.put("amounts.currency", code(currency.asString()));
        }
        var fields = new LinkedHashMap<String, JsonNode>();
        for (var total : List.of("net", "tax", "gross", "payable")) {
            fields.put("amounts." + total, amounts.path(total));
        }
        for (var list : List.of("rates", "advances")) {
            for (var index = 0; index < amounts.path(list).size(); index++) {
                for (var part : List.of("net", "tax", "gross")) {
                    fields.put(
                            "amounts." + list + "[" + index + "]." + part,
                            amounts.path(list).get(index).path(part));
                }
            }
        }
        fields.forEach((field, value) -> {
            var text = value.path("text");
            if (text.isString()) {
                PrintedAmounts.currencyOf(text.asString()).ifPresent(sign -> signs.put(field, code(sign)));
            }
        });
        if (signs.values().stream().distinct().count() > 1) {
            findings.add(new Finding(
                    Failed.SEVERAL_CURRENCIES,
                    List.copyOf(signs.keySet()),
                    null,
                    String.join(", ", signs.values().stream().distinct().toList())));
        }
    }

    // A sign several currencies use, $ alone, still differs from €: kept as printed.
    private static String code(String sign) {
        var currency = PrintedAmounts.currency(sign);
        return currency.doubt() == null ? currency.value() : Printed.plain(sign);
    }

    private static void dates(JsonNode payment, JsonNode normalised, List<Finding> findings) {
        var invoiceDate = day(normalised.at("/identity/invoiceDate"));
        var due = day(payment.path("dueDate"));
        var discount = day(payment.path("discountDate"));
        if (invoiceDate != null && due != null && due.isBefore(invoiceDate)) {
            findings.add(new Finding(
                    Failed.DUE_BEFORE_THE_INVOICE_DATE,
                    List.of("identity.invoiceDate", "payment.dueDate"),
                    invoiceDate.toString(),
                    due.toString()));
        }
        if (due != null && discount != null && discount.isAfter(due)) {
            findings.add(new Finding(
                    Failed.DISCOUNT_AFTER_THE_DUE_DATE,
                    List.of("payment.dueDate", "payment.discountDate"),
                    due.toString(),
                    discount.toString()));
        }
    }

    // Held to German rates unless something on the document says the sender is abroad, as the tax number is.
    private static boolean inGermany(JsonNode normalised) {
        return !Normalisation.abroad(
                normalisedOf(normalised.at("/sender/country")), normalisedOf(normalised.at("/sender/vatId")));
    }

    /** A normalised value as the normalisation gave it; null where it gave none. */
    static @Nullable Normalised normalisedOf(JsonNode value) {
        if (!value.isObject()) {
            return null;
        }
        return new Normalised(
                value.path("value").isString() ? value.get("value").asString() : null,
                value.path("doubt").isString()
                        ? Normalised.Doubt.valueOf(value.get("doubt").asString())
                        : null);
    }

    // Only a value read without doubt: one in doubt is a reason of its own already.
    private static @Nullable BigDecimal number(JsonNode value) {
        return !value.path("doubt").isString() && value.path("value").isString()
                ? new BigDecimal(value.get("value").asString())
                : null;
    }

    private static @Nullable LocalDate day(JsonNode value) {
        return !value.path("doubt").isString() && value.path("value").isString()
                ? LocalDate.parse(value.get("value").asString())
                : null;
    }

    /** Each value the findings mark, with the checks that failed on it. */
    static Map<String, List<String>> doubtsByField(List<Finding> findings) {
        var doubts = new LinkedHashMap<String, List<String>>();
        for (var finding : findings) {
            for (var field : finding.fields()) {
                doubts.computeIfAbsent(field, any -> new ArrayList<>())
                        .add(finding.check().name());
            }
        }
        return doubts;
    }
}
