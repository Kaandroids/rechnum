package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.analysis.AmountChecks.Failed;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Call C's positions as numbers, and whether they add up to call B's amounts (ADR 0052). */
class PositionNormalisationTest {

    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void readsEachPositionAsNumbers() {
        var values = normalise("NET", null, line("Kopierpapier A4", "10", "Pak.", "4,29 €", null, "42,90 €", "19 %"));

        var position = values.at("/positions/0");
        assertThat(position.at("/description/value").asString()).isEqualTo("Kopierpapier A4");
        assertThat(position.at("/quantity/value").asString()).isEqualTo("10");
        assertThat(position.at("/unitPrice/value").asString()).isEqualTo("4.29");
        assertThat(position.at("/amount/value").asString()).isEqualTo("42.90");
        assertThat(position.at("/rate/value").asString()).isEqualTo("19");
        // The positions' sum, which the check marks, is the one value computed.
        assertThat(values.at("/positionsSum/value").asString()).isEqualTo("42.90");
        assertThat(values.at("/computed").propertyNames()).containsExactly("positionsSum");
        assertThat(values.at("/computed/positionsSum/from").valueStream().map(JsonNode::asString))
                .containsExactly("positions[0].amount");
    }

    // Not printed, the line's amount is computed: quantity times unit price, less its discount, a percent or an amount.
    @Test
    void computesAnAmountTheDocumentLeavesOut() {
        var values = normalise(
                "NET",
                null,
                line("Stunden", "2,5", "Std.", "80,00 €", null, null, null),
                line("Monitor", "2", "St.", "300,00 €", "10 %", null, null),
                line("Kabel", "3", "St.", "10,00 €", "-5,00 €", null, null));

        assertThat(values.at("/positions/0/amount/value").asString()).isEqualTo("200.00");
        assertThat(values.at("/positions/1/amount/value").asString()).isEqualTo("540.00");
        assertThat(values.at("/positions/2/amount/value").asString()).isEqualTo("25.00");
        assertThat(values.at("/computed/positions[1].amount/rule").asString()).isEqualTo("QUANTITY_TIMES_PRICE");
        assertThat(values.at("/computed/positions[1].amount/from").valueStream().map(JsonNode::asString))
                .containsExactly("positions[1].quantity", "positions[1].unitPrice", "positions[1].discount");
    }

    @Test
    void anAnswerOffItsSchemaIsNoUseTryingAgain() {
        assertThatThrownBy(() -> PositionNormalisation.normalise(json.readTree("{\"positions\": {}}")))
                .isInstanceOf(PositionNormalisation.NotAsCallCGivesIt.class);
        assertThatThrownBy(() -> PositionNormalisation.normalise(
                        json.readTree("{\"positions\": [], \"amountsAre\": {\"value\": \"MAYBE\"}}")))
                .isInstanceOf(PositionNormalisation.NotAsCallCGivesIt.class);
    }

    // A line a person removed has no part on the document: it keeps its place, so the others keep theirs, but is not
    // on the invoice, so neither in the sum nor in the check (ADR 0052).
    @Test
    void aRemovedLineIsInNeitherTheSumNorTheCheck() {
        var callC = normalise(
                "NET",
                null,
                line("Papier", "1", null, null, null, "10,00 €", "19 %"),
                line(null, null, null, null, null, null, null),
                line("Toner", "1", null, null, null, "20,00 €", "19 %"));

        assertThat(callC.at("/positions").size()).isEqualTo(3);
        assertThat(callC.at("/positionsSum/value").asString()).isEqualTo("30.00");
        assertThat(check(callC, rates(rate("19", "30.00")), "30.00", null)).isEmpty();
    }

    // For each rate, the lines make the rate's net amount, beyond a cent for each line.
    @Test
    void positionsThatAddUpToEachRatePass() {
        var callC = normalise(
                "NET",
                null,
                line("Papier", "1", null, null, null, "10,00 €", "19 %"),
                line("Kaffee", "1", null, null, null, "5,00 €", "7 %"),
                line("Toner", "1", null, null, null, "20,01 €", "19 %"));

        assertThat(check(callC, rates(rate("19", "30.00"), rate("7", "5.00")), "35.00", null))
                .isEmpty();
    }

    @Test
    void positionsThatDoNotAddUpNeedAction() {
        var callC = normalise(
                "NET",
                null,
                line("Papier", "1", null, null, null, "10,00 €", "19 %"),
                line("Toner", "1", null, null, null, "20,00 €", "19 %"));

        var findings = check(callC, rates(rate("19", "35.00")), "35.00", null);

        assertThat(findings).hasSize(1);
        assertThat(findings.getFirst().check()).isEqualTo(Failed.POSITIONS_DO_NOT_ADD_UP);
        assertThat(findings.getFirst().fields()).containsExactly("positionsSum");
        assertThat(findings.getFirst().expected()).isEqualTo("35.00");
        assertThat(findings.getFirst().found()).isEqualTo("30.00");
    }

    // Lines that show no rate are of the invoice's one rate; gross lines make net and tax.
    @Test
    void grossLinesWithoutARateAreComparedWithTheGrossOfTheOneRate() {
        var callC = normalise(
                "GROSS",
                null,
                line("Kaffee", "2", null, null, null, "7,00 €", null),
                line("Kuchen", "1", null, null, null, "4,90 €", null));

        assertThat(check(callC, rates(rate("19", "10.00", "1.90")), "10.00", "11.90"))
                .isEmpty();
    }

    // Without an amount for each rate, the totals are compared.
    @Test
    void withoutRatesTheTotalNetIsCompared() {
        var callC = normalise("NET", null, line("Beratung", "1", null, null, null, "500,00 €", null));

        assertThat(check(callC, rates(), "500.00", null)).isEmpty();
        assertThat(check(callC, rates(), "600.00", null))
                .extracting(AmountChecks.Finding::check)
                .containsExactly(Failed.POSITIONS_DO_NOT_ADD_UP);
    }

    // A sum of what was read cannot match what was cut off: the cut-off is the finding.
    @Test
    void moreLinesPrintedThanReadIsACutOff() {
        var callC = normalise("NET", 250, line("Schraube", "1", null, null, null, "1,00 €", "19 %"));

        assertThat(check(callC, rates(rate("19", "250.00")), "250.00", null))
                .extracting(AmountChecks.Finding::check)
                .containsExactly(Failed.POSITIONS_CUT_OFF);
    }

    // A doubtful amount is its own doubt: no sum is made of it.
    @Test
    void aDoubtfulAmountLeavesTheSumToItsDoubt() {
        var callC = normalise("NET", null, line("Teil", "1", null, null, null, "1.234", "19 %"));

        assertThat(callC.at("/positions/0/amount/doubt").asString()).isEqualTo("AMBIGUOUS_AMOUNT");
        assertThat(check(callC, rates(rate("19", "99.00")), "99.00", null)).isEmpty();
    }

    // Whenever call C read the document, a sum: of nothing where it found no item lines, so the invoice says it read
    // them and a person may add those it missed (#452); none to check there.
    @Test
    void aSumWheneverCallCReadTheDocument() {
        var none = normalise("NOT_PRINTED", null);

        assertThat(none.at("/positionsSum/value").asString()).isEqualTo("0.00");
        assertThat(check(none, rates(rate("19", "10.00")), "10.00", null)).isEmpty();
        assertThat(normalise("NET", 12).at("/positionsSum/value").asString()).isEqualTo("0.00");
    }

    // Each line removed by a person: no item lines to add up, as for a document without them.
    @Test
    void everyLineRemovedIsNoLineToCheck() {
        var removed = normalise(
                "NET",
                null,
                line(null, null, null, null, null, null, null),
                line(null, null, null, null, null, null, null));

        assertThat(check(removed, rates(rate("19", "100.00")), "100.00", null)).isEmpty();
    }

    @Test
    void noPositionsNoCheck() {
        assertThat(check(normalise("NOT_PRINTED", null), rates(rate("19", "10.00")), "10.00", null))
                .isEmpty();
    }

    // A rate the lines show and call B has no amount for: the totals decide.
    @Test
    void aRateCallBHasNoAmountForLeavesItToTheTotals() {
        var callC = normalise("NET", null, line("Teil", "1", null, null, null, "10,00 €", "7 %"));

        assertThat(check(callC, rates(rate("19", "10.00")), "10.00", null)).isEmpty();
        assertThat(check(callC, rates(rate("7", null)), "12.00", null))
                .extracting(AmountChecks.Finding::check)
                .containsExactly(Failed.POSITIONS_DO_NOT_ADD_UP);
    }

    // Gross lines, the rate's tax not printed: the gross total decides.
    @Test
    void grossLinesWithoutTheRatesTaxAreComparedWithTheGrossTotal() {
        var callC = normalise("GROSS", null, line("Essen", "1", null, null, null, "11,90 €", "19 %"));

        assertThat(check(callC, rates(rate("19", "10.00")), "10.00", "11.90")).isEmpty();
        assertThat(check(callC, rates(rate("19", "10.00")), "10.00", "12.90")).hasSize(1);
    }

    // Several rates and a line without one: which rate it belongs to is not known, so the totals decide.
    @Test
    void aLineWithoutARateAmongSeveralRatesLeavesItToTheTotals() {
        var callC = normalise(
                "NET",
                null,
                line("Kaffee", "1", null, null, null, "5,00 €", "7 %"),
                line("Pauschale", "1", null, null, null, "10,00 €", null));

        assertThat(check(callC, rates(rate("19", "10.00"), rate("7", "5.00")), "15.00", null))
                .isEmpty();
    }

    // Without the amounts to compare with, nothing is found.
    @Test
    void withoutCallBsTotalsThereIsNothingToCompare() {
        var callC = normalise("GROSS", null, line("Essen", "1", null, null, null, "11,90 €", null));

        assertThat(check(callC, rates(), "10.00", null)).isEmpty();
    }

    // Read up to the most a call gives: whatever the document says it prints, it may have more.
    @Test
    void asManyLinesAsACallGivesIsACutOff() {
        var lines = new String[PositionNormalisation.MOST];
        java.util.Arrays.fill(lines, line("Schraube", "1", null, null, null, "1,00 €", "19 %"));

        assertThat(check(normalise("NET", null, lines), rates(rate("19", "120.00")), "120.00", null))
                .extracting(AmountChecks.Finding::check)
                .containsExactly(Failed.POSITIONS_CUT_OFF);
    }

    // A doubtful quantity, price or discount computes no amount: the line keeps no amount, and no sum is made.
    @Test
    void aDoubtfulPartComputesNoAmount() {
        var values = normalise(
                "NET",
                null,
                line("Teil", "1.000", "St.", "1,00 €", null, null, null),
                line("Teil", "2", "St.", "1,00 €", "viel", null, null),
                line("Teil", "2", "St.", null, null, null, null));

        assertThat(values.at("/positions/0/amount").isNull()).isTrue();
        assertThat(values.at("/positions/1/amount").isNull()).isTrue();
        assertThat(values.at("/positions/1/discount/doubt").asString()).isEqualTo("NOT_AN_AMOUNT");
        assertThat(values.at("/positions/2/amount").isNull()).isTrue();
        // A line with no amount at all leaves the sum unchecked, and says so.
        assertThat(check(values, rates(rate("19", "3.00")), "3.00", null))
                .extracting(AmountChecks.Finding::check)
                .containsExactly(Failed.POSITION_WITHOUT_AMOUNT);
    }

    // Without call C's answer, as for an invoice analysed before it, call B's values are as they were.
    @Test
    void withoutCallCCallBsValuesStayAsTheyAre() {
        var callB = json.readTree("{\"amounts\": {}}");

        assertThat(PositionNormalisation.withPositions(callB, null)).isSameAs(callB);
        assertThat(PositionNormalisation.withPositions(callB, json.nullNode())).isSameAs(callB);
        var withComputed = PositionNormalisation.withPositions(
                json.readTree("{\"computed\": {\"amounts.tax\": {}}}"),
                json.readTree("{\"positions\": [], \"computed\": {\"positions[0].amount\": {}}}"));
        assertThat(withComputed.at("/computed").propertyNames()).containsExactly("amounts.tax", "positions[0].amount");
    }

    // Lines the document prints and none read, a cut-off answer, or as many as a call gives without a count: cut off.
    // As many read as the count says is no cut-off, the most a call gives included.
    @Test
    void aCutOffIsToldFromAWholeReading() {
        assertThat(check(normalise("NET", 12), rates(rate("19", "10.00")), "10.00", null))
                .extracting(AmountChecks.Finding::check)
                .containsExactly(Failed.POSITIONS_CUT_OFF);
        var cutOff = json.valueToTree(PositionNormalisation.normalise(json.valueToTree(PositionReading.CUT_OFF)));
        assertThat(check((JsonNode) cutOff, rates(rate("19", "10.00")), "10.00", null))
                .extracting(AmountChecks.Finding::check)
                .containsExactly(Failed.POSITIONS_CUT_OFF);

        var lines = new String[PositionNormalisation.MOST];
        java.util.Arrays.fill(lines, line("Schraube", "1", null, null, null, "1,00 €", "19 %"));
        assertThat(check(
                        normalise("NET", PositionNormalisation.MOST, lines),
                        rates(rate("19", "120.00")),
                        "120.00",
                        null))
                .isEmpty();
    }

    // A document that says neither net nor gross: its lines pass if they make either.
    @Test
    void linesThatSayNeitherNetNorGrossPassAsEither() {
        var callC = normalise("NOT_PRINTED", null, line("Essen", "1", null, null, null, "11,90 €", "19 %"));

        assertThat(check(callC, rates(rate("19", "10.00", "1.90")), "10.00", "11.90"))
                .isEmpty();
        assertThat(check(callC, rates(rate("19", "11.90", "2.26")), "11.90", "14.16"))
                .isEmpty();
        assertThat(check(callC, rates(rate("19", "20.00", "3.80")), "20.00", "23.80"))
                .extracting(AmountChecks.Finding::check)
                .containsExactly(Failed.POSITIONS_DO_NOT_ADD_UP);
    }

    // As call B's own checks: a cent and half a cent for each line, so many lines hide no misread line.
    @Test
    void theToleranceIsCallBsRoundingNotACentForEachLine() {
        var lines = new String[100];
        java.util.Arrays.fill(lines, line("Teil", "1", null, null, null, "1,00 €", "19 %"));
        lines[0] = line("Teil", "1", null, null, null, "0,10 €", "19 %");

        assertThat(check(normalise("NET", 100, lines), rates(rate("19", "100.00")), "100.00", null))
                .extracting(AmountChecks.Finding::check)
                .containsExactly(Failed.POSITIONS_DO_NOT_ADD_UP);
    }

    private JsonNode normalise(String amountsAre, Integer count, String... lines) {
        var answer = "{\"amountsAre\": {\"value\": \"" + amountsAre + "\", \"evidence\": null}, \"count\": " + count
                + ", \"positions\": [" + String.join(",", lines) + "]}";
        return json.valueToTree(PositionNormalisation.normalise(json.readTree(answer)));
    }

    private List<AmountChecks.Finding> check(JsonNode callC, String rates, String net, String gross) {
        var callB = json.readTree("{\"amounts\": {\"rates\": " + rates + ", \"net\": " + value(net) + ", \"gross\": "
                + value(gross) + "}, \"computed\": {}}");
        return PositionNormalisation.check(PositionNormalisation.withPositions(callB, callC));
    }

    private static String rates(String... rates) {
        return "[" + String.join(",", rates) + "]";
    }

    private static String rate(String rate, String net) {
        return rate(rate, net, null);
    }

    private static String rate(String rate, String net, String tax) {
        return "{\"rate\": " + value(rate) + ", \"net\": " + value(net) + ", \"tax\": " + value(tax) + "}";
    }

    private static String value(String value) {
        return value == null ? "null" : "{\"value\": \"" + value + "\", \"doubt\": null}";
    }

    private static String line(
            String description,
            String quantity,
            String unit,
            String unitPrice,
            String discount,
            String amount,
            String rate) {
        return "{\"description\": " + printed(description) + ", \"quantity\": " + printed(quantity) + ", \"unit\": "
                + printed(unit) + ", \"unitPrice\": " + printed(unitPrice) + ", \"discount\": " + printed(discount)
                + ", \"amount\": " + printed(amount) + ", \"rate\": " + printed(rate) + "}";
    }

    private static String printed(String text) {
        return text == null ? "null" : "{\"text\": \"" + text + "\", \"page\": 1, \"label\": null, \"confidence\": 95}";
    }
}
