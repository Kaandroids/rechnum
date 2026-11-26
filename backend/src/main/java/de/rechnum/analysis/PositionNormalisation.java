package de.rechnum.analysis;

import de.rechnum.analysis.AmountChecks.Failed;
import de.rechnum.analysis.AmountChecks.Finding;
import de.rechnum.analysis.StepDescription.Kind;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * Reads call C's positions as numbers and computes a line's amount where the document leaves it out (ADR 0052): the
 * quantity times the unit price, less the line's discount. Whether the positions add up to call B's amounts is checked
 * where the amounts are judged ({@link #check}), with call B's own checks.
 */
@Component
class PositionNormalisation implements AnalysisStep {

    /** More do not fit in one answer (PositionReading.MAX_OUTPUT_TOKENS); a document with more needs a person. */
    static final int MOST = 120;

    /** The positions' sum, which their check marks: the invoice shows it under the positions. */
    static final String SUM = "positionsSum";

    private static final BigDecimal HUNDRED = new BigDecimal("100");
    private static final BigDecimal CENT = new BigDecimal("0.01");
    private static final BigDecimal HALF_A_CENT = new BigDecimal("0.005");
    private static final Set<String> AMOUNTS_ARE = Set.of("NET", "GROSS", "NOT_PRINTED");

    @Override
    public String id() {
        return "normalisePositions";
    }

    @Override
    public int version() {
        // 2: the positions' sum, as a computed value the check marks.
        // 3: a sum also of no positions, as call C read the document (#452).
        return 3;
    }

    @Override
    public StepDescription description() {
        return new StepDescription(
                Kind.CODE,
                "Reads call C's positions as numbers, and computes a line's amount the document leaves out.",
                List.of("positions"),
                List.of(
                        "each position's quantity, unit price, discount, amount and rate as exact decimals",
                        "why a value is doubtful, if it cannot be read as what it should be",
                        "computed amounts: quantity times unit price, less the line's discount",
                        "the positions' sum, which their check against call B's amounts marks"));
    }

    @Override
    public Object run(StepContext context) {
        return normalise(context.output("positions"));
    }

    /** @throws NotAsCallCGivesIt if the answer is not built as call C's schema says */
    static Map<String, Object> normalise(JsonNode read) {
        if (!read.path("positions").isArray() || !read.path("amountsAre").isObject()) {
            throw new NotAsCallCGivesIt("positions is no list, or amountsAre no object");
        }
        var amountsAre = read.get("amountsAre").path("value").asString("");
        if (!AMOUNTS_ARE.contains(amountsAre)) {
            throw new NotAsCallCGivesIt("amountsAre is " + amountsAre);
        }
        var computed = new LinkedHashMap<String, Object>();
        var positions = new ArrayList<Map<String, @Nullable Normalised>>();
        var printed = read.get("positions");
        for (var index = 0; index < printed.size(); index++) {
            var line = printed.get(index);
            var position = new LinkedHashMap<String, @Nullable Normalised>();
            position.put("description", parse(line, "description", PrintedAddresses::text));
            position.put("quantity", parse(line, "quantity", PrintedNumbers::quantity));
            position.put("unit", parse(line, "unit", PrintedAddresses::text));
            position.put("unitPrice", parse(line, "unitPrice", PrintedNumbers::unitPrice));
            position.put("discount", parse(line, "discount", PositionNormalisation::discount));
            position.put("amount", parse(line, "amount", PrintedAmounts::amount));
            position.put("rate", parse(line, "rate", PrintedAmounts::rate));
            if (position.get("amount") == null) {
                var amount = amountOf(position);
                if (amount != null) {
                    var path = "positions[" + index + "]";
                    var from = new ArrayList<>(List.of(path + ".quantity", path + ".unitPrice"));
                    if (position.get("discount") != null) {
                        from.add(path + ".discount");
                    }
                    computed.put(path + ".amount", Map.of("rule", "QUANTITY_TIMES_PRICE", "from", from));
                    position.put("amount", Normalised.of(amount.toPlainString()));
                }
            }
            positions.add(position);
        }
        var values = new LinkedHashMap<String, Object>();
        values.put("amountsAre", Normalised.of(amountsAre));
        var count = read.path("count").isIntegralNumber() ? read.get("count").asInt() : null;
        var cutOff = read.path("cutOff").asBoolean(false);
        values.put("count", count);
        values.put("cutOff", cutOff);
        values.put("positions", positions);
        // What the positions add up to, as far as their amounts are known: the value the check against call B's
        // amounts is shown and judged on, as a computed value of the invoice (ADR 0052).
        // Also for a document without item lines, nothing: it says call C read the document, so a person may add the
        // positions it found none of (#452).
        var sum = BigDecimal.ZERO;
        var from = new ArrayList<String>();
        for (var index = 0; index < positions.size(); index++) {
            var amount = undoubted(positions.get(index).get("amount"));
            if (amount != null) {
                sum = sum.add(amount);
                from.add("positions[" + index + "].amount");
            }
        }
        values.put(SUM, Normalised.of(sum.setScale(2, RoundingMode.HALF_UP).toPlainString()));
        computed.put(SUM, Map.of("rule", "SUM_OF_POSITIONS", "from", from));
        values.put("computed", computed);
        return values;
    }

    /**
     * The positions against call B's amounts (ADR 0052): their amounts, for each rate, must make the rate's net amount,
     * or its net and tax where the lines are gross, beyond a cent for each line's rounding. Where the lines show no
     * rate and the invoice charges one, they are of that rate; where call B prints no amount for each rate, the totals
     * are compared; lines that say neither net nor gross pass as either. A position whose amount is doubtful leaves the
     * sum to that doubt; one with no amount at all is a finding of its own.
     *
     * @param values call B's and call C's normalised values together ({@link #withPositions})
     */
    static List<Finding> check(JsonNode values) {
        var positions = values.path("positions");
        if (!positions.isArray()) {
            return List.of();
        }
        var count = values.path("count");
        if (values.path("cutOff").asBoolean(false)
                || count.isIntegralNumber() && count.asInt() > positions.size()
                || !count.isIntegralNumber() && positions.size() >= MOST) {
            // A sum of what was read cannot match: the cut-off is the finding, not the sum (ADR 0052).
            return List.of(new Finding(
                    Failed.POSITIONS_CUT_OFF,
                    List.of(SUM),
                    count.isIntegralNumber() ? String.valueOf(count.asInt()) : null,
                    String.valueOf(positions.size())));
        }
        if (positions.valueStream().allMatch(PositionNormalisation::removed)) {
            // None, or each removed by a person: no item lines to add up (ADR 0052).
            return List.of();
        }
        var amountsAre = values.path("amountsAre").path("value").asString("");
        var rates = values.path("amounts").path("rates");
        var onlyRate = rates.size() == 1 ? number(rates.get(0).path("rate")) : null;
        var byRate = new LinkedHashMap<BigDecimal, BigDecimal>();
        var lines = new LinkedHashMap<BigDecimal, Integer>();
        var total = BigDecimal.ZERO;
        var everyLineHasARate = true;
        var counted = 0;
        for (var position : positions) {
            if (removed(position)) {
                // Removed by a person: not on the invoice, so not in its sum (ADR 0052).
                continue;
            }
            counted++;
            if (position.path("amount").path("doubt").isString()) {
                // The doubt of its amount says what is wrong: no sum is made of it.
                return List.of();
            }
            var amount = number(position.path("amount"));
            if (amount == null) {
                // Neither printed nor computable: the sum cannot be checked, and that is a finding of its own.
                return List.of(new Finding(Failed.POSITION_WITHOUT_AMOUNT, List.of(SUM), null, null));
            }
            total = total.add(amount);
            var rate = position.path("rate").isObject() ? number(position.path("rate")) : onlyRate;
            if (rate == null) {
                everyLineHasARate = false;
                continue;
            }
            byRate.merge(rate.stripTrailingZeros(), amount, BigDecimal::add);
            lines.merge(rate.stripTrailingZeros(), 1, Integer::sum);
        }
        // Lines that say neither net nor gross pass as either: what they add up to tells.
        var tries = amountsAre.equals("GROSS")
                ? List.of(true)
                : amountsAre.equals("NET") ? List.of(false) : List.of(false, true);
        List<Finding> findings = List.of();
        for (var gross : tries) {
            findings = everyLineHasARate && !byRate.isEmpty() && rates.size() > 0
                    ? byRate(byRate, lines, rates, values, gross, total, counted)
                    : totals(values, gross, total, counted);
            if (findings.isEmpty()) {
                return findings;
            }
        }
        return findings;
    }

    private static List<Finding> byRate(
            Map<BigDecimal, BigDecimal> byRate,
            Map<BigDecimal, Integer> lines,
            JsonNode rates,
            JsonNode values,
            boolean gross,
            BigDecimal total,
            int count) {
        var findings = new ArrayList<Finding>();
        for (var entry : byRate.entrySet()) {
            var index = rateIndex(rates, entry.getKey());
            var expected = index < 0 ? null : invoiceAmount(rates.get(index), gross);
            if (expected == null) {
                // A rate call B has no amount for: the totals decide.
                return totals(values, gross, total, count);
            }
            if (beyondRounding(entry.getValue(), expected, lines.get(entry.getKey()))) {
                findings.add(new Finding(
                        Failed.POSITIONS_DO_NOT_ADD_UP,
                        List.of(SUM),
                        expected.toPlainString(),
                        entry.getValue().toPlainString()));
            }
        }
        return findings;
    }

    private static List<Finding> totals(JsonNode values, boolean gross, BigDecimal total, int lines) {
        var amounts = values.path("amounts");
        var expected = gross ? number(amounts.path("gross")) : number(amounts.path("net"));
        if (expected == null || !beyondRounding(total, expected, lines)) {
            return List.of();
        }
        return List.of(new Finding(
                Failed.POSITIONS_DO_NOT_ADD_UP, List.of(SUM), expected.toPlainString(), total.toPlainString()));
    }

    // As call B's own checks allow: a cent, and half a cent for each line, which may have been rounded on its own.
    private static boolean beyondRounding(BigDecimal sum, BigDecimal expected, int lines) {
        return sum.subtract(expected).abs().compareTo(CENT.add(HALF_A_CENT.multiply(BigDecimal.valueOf(lines)))) > 0;
    }

    private static int rateIndex(JsonNode rates, BigDecimal rate) {
        for (var index = 0; index < rates.size(); index++) {
            var printed = number(rates.get(index).path("rate"));
            if (printed != null && printed.compareTo(rate) == 0) {
                return index;
            }
        }
        return -1;
    }

    private static @Nullable BigDecimal invoiceAmount(JsonNode rate, boolean gross) {
        var net = number(rate.path("net"));
        if (!gross) {
            return net;
        }
        var tax = number(rate.path("tax"));
        return net == null || tax == null ? null : net.add(tax);
    }

    // Quantity times unit price, less the discount: a percent of it, or an amount off. Null if either is not read.
    private static @Nullable BigDecimal amountOf(Map<String, @Nullable Normalised> position) {
        var quantity = undoubted(position.get("quantity"));
        var price = undoubted(position.get("unitPrice"));
        if (quantity == null || price == null) {
            return null;
        }
        var amount = quantity.multiply(price);
        var discount = position.get("discount");
        if (discount != null) {
            if (discount.doubt() != null || discount.value() == null) {
                return null;
            }
            amount = discount.value().endsWith("%")
                    ? amount.multiply(HUNDRED.subtract(
                                    new BigDecimal(discount.value().replace("%", ""))))
                            .divide(HUNDRED)
                    : amount.subtract(new BigDecimal(discount.value()).abs());
        }
        return amount.setScale(2, RoundingMode.HALF_UP);
    }

    // A discount is a percent, kept as "10%", or an amount off, kept as its decimal.
    private static Normalised discount(String printed) {
        return printed.contains("%")
                ? PrintedAmounts.rate(printed).doubt() == null
                        ? Normalised.of(PrintedAmounts.rate(printed).value() + "%")
                        : PrintedAmounts.rate(printed)
                : PrintedAmounts.amount(printed);
    }

    private static @Nullable Normalised parse(JsonNode line, String field, Function<String, Normalised> reader) {
        var value = line.get(field);
        if (value == null || !value.isObject()) {
            return null;
        }
        var text = value.get("text");
        return text == null || !text.isString() || text.asString().isBlank() ? null : reader.apply(text.asString());
    }

    // A line with no part on the document: one a person removed, kept in its place so the others keep theirs.
    private static boolean removed(JsonNode position) {
        return position.valueStream().allMatch(JsonNode::isNull);
    }

    private static @Nullable BigDecimal undoubted(@Nullable Normalised value) {
        return value == null || value.doubt() != null || value.value() == null ? null : new BigDecimal(value.value());
    }

    // A value read without doubt, as AmountChecks takes it: a doubtful one decides nothing.
    private static @Nullable BigDecimal number(JsonNode value) {
        if (value.path("doubt").isString() || !value.path("value").isString()) {
            return null;
        }
        return new BigDecimal(value.get("value").asString());
    }

    /**
     * Adds call C's values beside call B's, in the tree {@link CallBValues} walks; call B's alone if there are none.
     */
    static JsonNode withPositions(JsonNode callB, @Nullable JsonNode callC) {
        if (callC == null || callC.isMissingNode() || callC.isNull()) {
            return callB;
        }
        var both = (ObjectNode) callB.deepCopy();
        for (var name : List.of("amountsAre", "count", "cutOff", "positions", SUM)) {
            if (callC.has(name)) {
                both.set(name, callC.get(name));
            }
        }
        if (callC.path("computed").isObject()) {
            var computed = both.has("computed") ? (ObjectNode) both.get("computed") : both.putObject("computed");
            callC.get("computed").properties().forEach(entry -> computed.set(entry.getKey(), entry.getValue()));
        }
        return both;
    }

    /** The output of call C is not built as its schema says. */
    static final class NotAsCallCGivesIt extends NoUseTryingAgain {

        NotAsCallCGivesIt(String what) {
            super("The output of positions is not built as call C's schema says: " + what);
        }
    }
}
