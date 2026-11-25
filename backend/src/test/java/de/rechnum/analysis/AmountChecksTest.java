package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.analysis.AmountChecks.Failed;
import de.rechnum.analysis.AmountChecks.Finding;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import java.util.function.Predicate;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The checks of call B's values against each other (ADR 0050): on the sample documents, which were made with some of
 * these faults, and on answers made up for the faults no sample prints.
 */
class AmountChecksTest {

    private final JsonMapper json = JsonMapper.builder().build();

    // The samples that print a fault on purpose are found; every other sample passes, so a correct invoice does not
    // ask for action because of these checks.
    @Test
    void findsTheFaultsTheSamplesWereMadeWithAndNothingElse() {
        for (var recording : PromptFiles.recordings(AmountReading.PROMPT, AmountReading.VERSION)) {
            var b = PromptFiles.answer(recording);
            var gross = b.at("/amounts/gross/text").asString("");
            var checks = check(recording).stream().map(Finding::check).toList();
            if (gross.equals("1.546,97 €")) {
                assertThat(checks).as("the wrong sum").containsExactly(Failed.NET_AND_TAX_ARE_NOT_GROSS);
            } else if (gross.equals("1.492,05 €")) {
                assertThat(checks).as("the tax too high").containsExactly(Failed.RATE_AND_TAX_DO_NOT_FIT);
            } else {
                assertThat(checks)
                        .as("%s, gross %s", recording.getFileName(), gross)
                        .isEmpty();
            }
        }
    }

    @Test
    void saysWhatItFoundSoAPersonCanCompare() {
        var findings = check(sample(
                answer -> "1.546,97 €".equals(answer.at("/amounts/gross/text").asString(null))));

        assertThat(findings)
                .containsExactly(new Finding(
                        Failed.NET_AND_TAX_ARE_NOT_GROSS,
                        List.of("amounts.net", "amounts.tax", "amounts.gross"),
                        "1479.05",
                        "1546.97"));
    }

    // One cent per rate, and half a cent per line where each line is rounded: the sample rounded per line passes.
    @Test
    void allowsForRoundingPerLine() {
        var rounded = values("""
                "rates": [{"rate": {"value": "19"}, "net": {"value": "100.00"}, "tax": {"value": "19.03"},
                           "itemLines": 6}], "net": null, "tax": null, "gross": null""");
        var beyond = values("""
                "rates": [{"rate": {"value": "19"}, "net": {"value": "100.00"}, "tax": {"value": "19.04"},
                           "itemLines": 6}], "net": null, "tax": null, "gross": null""");

        assertThat(checks(rounded)).isEmpty();
        assertThat(checks(beyond)).containsExactly(Failed.RATE_AND_TAX_DO_NOT_FIT);
    }

    @Test
    void findsRatesThatDoNotAddUpToTheTotals() {
        var values = values("""
                "rates": [{"rate": {"value": "7"}, "net": {"value": "260.00"}, "tax": {"value": "18.20"}},
                          {"rate": {"value": "19"}, "net": {"value": "146.40"}, "tax": {"value": "27.82"}}],
                "net": {"value": "416.40"}, "tax": {"value": "46.02"}, "gross": null""");

        assertThat(checks(values)).containsExactly(Failed.RATES_DO_NOT_ADD_UP);
    }

    @Test
    void findsAdvancesThatDoNotLeaveTheAmountPayable() {
        var values = values("""
                "rates": [], "net": null, "tax": null, "gross": {"value": "21420.00"},
                "advances": [{"gross": {"value": "9520.00"}}], "payable": {"value": "4760.00"}""");

        assertThat(checks(values)).containsExactly(Failed.ADVANCES_DO_NOT_ADD_UP);
    }

    @Test
    void findsNegativeTotalsOnlyOnAnInvoiceThatShouldHaveNone() {
        var negative = values("\"rates\": [], \"net\": null, \"tax\": null, \"gross\": {\"value\": \"-76.16\"}");

        assertThat(checks(negative, "RECHNUNG", germanSender())).containsExactly(Failed.NEGATIVE_ON_AN_INVOICE);
        assertThat(checks(negative, "RECHNUNGSKORREKTUR", germanSender())).isEmpty();
        assertThat(checks(negative, "GUTSCHRIFT", germanSender())).isEmpty();
    }

    // A sender abroad charges its own country's rates: 20 % is Austria's.
    @Test
    void holdsOnlyASenderInGermanyToGermanRates() {
        var twenty =
                values("\"rates\": [{\"rate\": {\"value\": \"20\"}}], \"net\": null, \"tax\": null, \"gross\": null");
        var austrian = json.readTree(
                "{\"sender\": {\"country\": null, \"vatId\": {\"value\": \"ATU61234569\", \"doubt\": null}}}");

        assertThat(checks(twenty, "RECHNUNG", germanSender())).containsExactly(Failed.UNKNOWN_RATE);
        assertThat(checks(twenty, "RECHNUNG", austrian)).isEmpty();
        var flatRate =
                values("\"rates\": [{\"rate\": {\"value\": \"7.8\"}}], \"net\": null, \"tax\": null, \"gross\": null");
        assertThat(checks(flatRate, "RECHNUNG", germanSender())).isEmpty();
    }

    @Test
    void findsAmountsInSeveralCurrencies() {
        var printed = json.readTree("""
                {"amounts": {"net": {"text": "100,00 €"}, "gross": {"text": "$ 119.00"}}}""");

        var findings = AmountChecks.check(
                values("\"rates\": [], \"net\": null, \"tax\": null, \"gross\": null"),
                kind("RECHNUNG"),
                germanSender(),
                printed);

        assertThat(findings)
                .containsExactly(new Finding(
                        Failed.SEVERAL_CURRENCIES, List.of("amounts.net", "amounts.gross"), null, "EUR, $"));
    }

    @Test
    void findsDatesThatCannotBeRight() {
        var values = json.readTree("""
                {"amounts": {"rates": []}, "payment": {"dueDate": {"value": "2026-11-10"},
                 "discountDate": {"value": "2026-11-20"}}}""");

        assertThat(checks(values))
                .containsExactly(Failed.DUE_BEFORE_THE_INVOICE_DATE, Failed.DISCOUNT_AFTER_THE_DUE_DATE);
    }

    // A doubtful value is a reason of its own already: checked with, it would only add a second one. A misread year
    // keeps its value, doubtful, and is not compared with.
    @Test
    void checksNothingWithADoubtfulValue() {
        var values = json.readTree("""
                {"amounts": {"rates": [], "net": {"value": "100.00"},
                             "tax": {"value": null, "doubt": "AMBIGUOUS_AMOUNT"}, "gross": {"value": "150.00"}},
                 "payment": {"dueDate": {"value": "1926-11-10", "doubt": "IMPLAUSIBLE_DATE"}}}""");

        assertThat(checks(values)).isEmpty();
    }

    // The assessment judges each of call B's values as it judges call A's: the model's confidence, what the
    // normalisation found, and the checks; a computed value by the checks alone, as it has no confidence.
    @Test
    void theAssessmentJudgesEachValueByItsConfidenceItsReadingAndTheChecks() {
        var wrongSum = judged(sample(
                answer -> "1.546,97 €".equals(answer.at("/amounts/gross/text").asString(null))));
        assertThat(wrongSum.at("/values/amounts.gross/doubts").valueStream().map(JsonNode::asString))
                .containsExactly("NET_AND_TAX_ARE_NOT_GROSS");
        assertThat(wrongSum.at("/values/amounts.gross/confidence").asInt()).isBetween(1, 100);
        assertThat(wrongSum.at("/checks/0/check").asString()).isEqualTo("NET_AND_TAX_ARE_NOT_GROSS");

        var wrongIban = judged(
                sample(answer -> answer.at("/payment/iban/text").asString("").endsWith("0130 01")));
        assertThat(wrongIban.at("/values/payment.iban/doubts").valueStream().map(JsonNode::asString))
                .containsExactly("IBAN_CHECK_DIGITS");

        var discount = judged(sample(
                answer -> "2 %".equals(answer.at("/payment/discountRate/text").asString(null))));
        assertThat(discount.at("/values/payment.discountAmount/confidence").isMissingNode())
                .isTrue();
        assertThat(discount.at("/values/payment.discountAmount/doubts").isEmpty())
                .isTrue();
    }

    private JsonNode judged(Path callB) {
        var read = callA(callB);
        JsonNode normalised = json.valueToTree(Normalisation.normalise(read));
        var printed = PromptFiles.answer(callB);
        JsonNode values =
                json.valueToTree(AmountNormalisation.normalise(printed, normalised, () -> LocalDate.of(2026, 11, 25)));
        return json.valueToTree(Assessment.amounts(printed, values, read, normalised, Assessment.Thresholds.DEFAULT));
    }

    private JsonNode callA(Path callB) {
        var name = callB.getFileName();
        return PromptFiles.answer(PromptFiles.recordings(DocumentReading.PROMPT, DocumentReading.VERSION).stream()
                .filter(file -> file.getFileName().equals(name))
                .findFirst()
                .orElseThrow());
    }

    private List<Finding> check(Path callB) {
        var name = callB.getFileName();
        var read = PromptFiles.answer(PromptFiles.recordings(DocumentReading.PROMPT, DocumentReading.VERSION).stream()
                .filter(file -> file.getFileName().equals(name))
                .findFirst()
                .orElseThrow());
        JsonNode normalised = json.valueToTree(Normalisation.normalise(read));
        var printed = PromptFiles.answer(callB);
        JsonNode values =
                json.valueToTree(AmountNormalisation.normalise(printed, normalised, () -> LocalDate.of(2026, 11, 25)));
        return AmountChecks.check(values, read, normalised, printed);
    }

    private Path sample(Predicate<JsonNode> which) {
        return PromptFiles.recordings(AmountReading.PROMPT, AmountReading.VERSION).stream()
                .filter(file -> which.test(PromptFiles.answer(file)))
                .findFirst()
                .orElseThrow();
    }

    private List<Failed> checks(JsonNode values) {
        return checks(values, "RECHNUNG", germanSender());
    }

    private List<Failed> checks(JsonNode values, String kind, JsonNode normalised) {
        return AmountChecks.check(values, kind(kind), normalised, json.readTree("{}")).stream()
                .map(Finding::check)
                .toList();
    }

    private JsonNode values(String amounts) {
        return json.readTree("{\"amounts\": {" + amounts + "}, \"payment\": {}}");
    }

    private JsonNode kind(String kind) {
        return json.readTree("{\"document\": {\"kind\": {\"value\": \"" + kind + "\"}}}");
    }

    private JsonNode germanSender() {
        return json.readTree("""
                {"identity": {"invoiceDate": {"value": "2026-11-18", "doubt": null}},
                 "sender": {"country": null, "vatId": {"value": "DE811111113", "doubt": null}}}""");
    }
}
