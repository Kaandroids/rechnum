package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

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

    // One cent per rate, and half a cent for each line where each line is rounded: six lines allow four cents.
    @Test
    void allowsForRoundingPerLine() {
        var rounded = values("""
                "rates": [{"rate": {"value": "19"}, "net": {"value": "100.00"}, "tax": {"value": "19.04"},
                           "itemLines": 6}], "net": null, "tax": null, "gross": null""");
        var beyond = values("""
                "rates": [{"rate": {"value": "19"}, "net": {"value": "100.00"}, "tax": {"value": "19.05"},
                           "itemLines": 6}], "net": null, "tax": null, "gross": null""");

        assertThat(checks(rounded)).isEmpty();
        // The rate too: it may be the one read wrong.
        assertThat(AmountChecks.check(beyond, kind("RECHNUNG"), germanSender(), json.readTree("{}"))
                        .getFirst()
                        .fields())
                .containsExactly("amounts.rates[0].rate", "amounts.rates[0].net", "amounts.rates[0].tax");
    }

    // Net and gross imply a rate rounded to the cent: 8,40 € and 10,00 € make 19.05 %, which is 19 % rounded.
    @Test
    void takesARateNetAndGrossImplyByTheTaxItGives() {
        var implied = "{\"amounts.rates[0].rate\": {\"rule\": \"IMPLIED_BY_NET_AND_GROSS\"}}";
        var nineteen = values("""
                "rates": [{"rate": {"value": "19.05"}, "net": {"value": "8.40"}, "tax": {"value": "1.60"}}],
                "net": {"value": "8.40"}, "tax": {"value": "1.60"}, "gross": {"value": "10.00"}""", implied);
        var seventeen = values("""
                "rates": [{"rate": {"value": "17"}, "net": {"value": "100.00"}, "tax": {"value": "17.00"}}],
                "net": {"value": "100.00"}, "tax": {"value": "17.00"}, "gross": {"value": "117.00"}""", implied);

        assertThat(checks(nineteen)).isEmpty();
        assertThat(checks(seventeen)).containsExactly(Failed.UNKNOWN_RATE);
    }

    // One rate too: its net amount is the total's.
    @Test
    void findsTheOnlyRateThatIsNotTheTotal() {
        var values = values("""
                "rates": [{"rate": {"value": "19"}, "net": {"value": "100.00"}, "tax": {"value": "19.00"}}],
                "net": {"value": "1000.00"}, "tax": {"value": "19.00"}, "gross": {"value": "1019.00"}""");

        assertThat(checks(values)).containsExactly(Failed.RATES_DO_NOT_ADD_UP);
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
        var negative = values("\"rates\": [], \"net\": {\"value\": \"-64.00\"}, \"tax\": null, \"gross\": null");

        assertThat(AmountChecks.check(negative, kind("RECHNUNG"), germanSender(), json.readTree("{}")))
                .containsExactly(new Finding(Failed.NEGATIVE_ON_AN_INVOICE, List.of("amounts.net"), null, "-64.00"));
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
        // A VAT id that could not be read tells nothing: the sender is taken as in Germany, as call A's reading takes
        // it.
        var misread = json.readTree(
                "{\"sender\": {\"country\": null, \"vatId\": {\"value\": \"0E811111113\", \"doubt\": \"NOT_A_VAT_ID\"}}}");
        assertThat(checks(twenty, "RECHNUNG", misread)).containsExactly(Failed.UNKNOWN_RATE);
        var flatRate =
                values("\"rates\": [{\"rate\": {\"value\": \"7.8\"}}], \"net\": null, \"tax\": null, \"gross\": null");
        assertThat(checks(flatRate, "RECHNUNG", germanSender())).isEmpty();
    }

    // A rate's amount and the currency printed apart count too.
    @Test
    void findsACurrencyOfARateOrPrintedApart() {
        var printed = json.readTree("""
                {"amounts": {"currency": {"text": "CHF"}, "gross": {"text": "100,00 €"},
                             "rates": [{"net": {"text": "100,00 $"}}]}}""");

        var findings = AmountChecks.check(
                values("\"rates\": [], \"net\": null, \"tax\": null, \"gross\": null"),
                kind("RECHNUNG"),
                germanSender(),
                printed);

        assertThat(findings.getFirst().fields())
                .containsExactly("amounts.currency", "amounts.gross", "amounts.rates[0].net");
        assertThat(findings.getFirst().found()).isEqualTo("CHF, EUR, $");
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

        assertThat(AmountChecks.check(values, kind("RECHNUNG"), germanSender(), json.readTree("{}")).stream()
                        .map(Finding::fields))
                .containsExactly(
                        List.of("identity.invoiceDate", "payment.dueDate"),
                        List.of("payment.dueDate", "payment.discountDate"));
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
        assertThat(discount.at("/values/payment.discountAmount").isObject()).isTrue();
        assertThat(discount.at("/values/payment.discountAmount/confidence").isMissingNode())
                .isTrue();
        assertThat(discount.at("/values/payment.discountAmount/doubts").isArray())
                .isTrue();
        assertThat(discount.at("/values/payment.discountAmount/doubts").isEmpty())
                .isTrue();
        // A choice is judged under its own name, by its evidence's confidence.
        var card = judged(sample(
                answer -> "CARD".equals(answer.at("/payment/method/value").asString(null))
                        && answer.at("/payment/method/evidence").isObject()));
        assertThat(card.at("/values/payment.method/confidence").isInt()).isTrue();
        assertThat(card.at("/values/payment.method.evidence").isMissingNode()).isTrue();
    }

    // Positions that do not make the invoice's amount mark the positions as a whole, and the invoice needs action
    // (ADR 0052).
    @Test
    void positionsThatDoNotAddUpAreADoubtOfThePositions() {
        var values = json.readTree("""
                {"amounts": {"rates": [{"rate": {"value": "19", "doubt": null}, "net": {"value": "35.00", "doubt": null},
                                        "tax": null}],
                             "net": {"value": "35.00", "doubt": null}},
                 "payment": {}, "computed": {},
                 "amountsAre": {"value": "NET", "doubt": null}, "count": 1,
                 "positions": [{"amount": {"value": "30.00", "doubt": null}, "rate": {"value": "19", "doubt": null}}],
                 "positionsSum": {"value": "30.00", "doubt": null}}""");

        JsonNode judged = json.valueToTree(Assessment.amounts(
                json.readTree("{\"amounts\": {\"rates\": []}, \"payment\": {}}"),
                values,
                json.readTree("{}"),
                kind("RECHNUNG"),
                germanSender(),
                Assessment.Thresholds.DEFAULT));

        assertThat(judged.at("/values/positionsSum/doubts").valueStream().map(JsonNode::asString))
                .containsExactly("POSITIONS_DO_NOT_ADD_UP");
    }

    // A position's description is joined from the lines it wraps over: not finding it as one text is no doubt.
    @Test
    void aPositionsDescriptionNotFoundAsOneTextIsNoDoubt() {
        var printed = json.readTree("""
                {"amounts": {"rates": []}, "payment": {},
                 "positions": [{"description": {"text": "Kabel NYM-J 3x1,5 Ring 100 m", "page": 1, "confidence": 95},
                                "unit": {"text": "Ring", "page": 1, "confidence": 95}}]}""");
        var places = json.readTree("""
                {"positions[0].description": {"status": "NOT_FOUND"}, "positions[0].unit": {"status": "NOT_FOUND"}}""");

        JsonNode judged = json.valueToTree(Assessment.amounts(
                printed,
                json.readTree("{\"amounts\": {\"rates\": []}, \"payment\": {}, \"computed\": {}}"),
                places,
                kind("RECHNUNG"),
                germanSender(),
                Assessment.Thresholds.DEFAULT));

        assertThat(judged.at("/values/positions[0].description/doubts").isEmpty())
                .isTrue();
        assertThat(judged.at("/values/positions[0].unit/doubts").valueStream().map(JsonNode::asString))
                .containsExactly("NOT_ON_THE_DOCUMENT");
    }

    // A value not printed is not judged; a confidence the schema does not allow fails the step, naming call B.
    @Test
    void judgesNoValueThatIsNotPrintedAndRefusesAConfidenceOutOfBounds() {
        var blank = json.readTree("""
                {"amounts": {"rates": [], "gross": {"text": " ", "confidence": 40}}, "payment": {}}""");
        var empty = json.readTree("{\"amounts\": {\"rates\": []}, \"payment\": {}, \"computed\": {}}");
        // Computed where the answer has a blank text: judged as computed, without the blank's confidence.
        var computed = json.readTree("""
                {"amounts": {"rates": [], "gross": {"value": "1.00"}}, "payment": {},
                 "computed": {"amounts.gross": {"rule": "GROSS_LESS_ADVANCES"}}}""");
        JsonNode computedOverBlank = json.valueToTree(Assessment.amounts(
                blank, computed, json.readTree("{}"), kind("RECHNUNG"), germanSender(), Assessment.Thresholds.DEFAULT));
        assertThat(computedOverBlank.at("/values/amounts.gross").isObject()).isTrue();
        assertThat(computedOverBlank.at("/values/amounts.gross/confidence").isMissingNode())
                .isTrue();
        JsonNode judged = json.valueToTree(Assessment.amounts(
                blank, empty, json.readTree("{}"), kind("RECHNUNG"), germanSender(), Assessment.Thresholds.DEFAULT));
        assertThat(judged.at("/values").size()).isZero();

        // As for call A's values: one locate gave no place for is not taken as found.
        var printedGross = json.readTree("""
                {"amounts": {"rates": [], "gross": {"text": "1,00 €", "confidence": 90}}, "payment": {}}""");
        assertThatThrownBy(() -> Assessment.amounts(
                        printedGross,
                        empty,
                        json.readTree("{}"),
                        kind("RECHNUNG"),
                        germanSender(),
                        Assessment.Thresholds.DEFAULT))
                .isInstanceOf(Assessment.NoPlace.class)
                .hasMessageContaining("amounts.gross");

        var wild = json.readTree("""
                {"amounts": {"rates": [], "gross": {"text": "1,00 €", "confidence": 101}}, "payment": {}}""");
        assertThatThrownBy(() -> Assessment.amounts(
                        wild,
                        empty,
                        json.readTree("{}"),
                        kind("RECHNUNG"),
                        germanSender(),
                        Assessment.Thresholds.DEFAULT))
                .isInstanceOf(AmountNormalisation.NotAsCallBGivesIt.class)
                .hasMessageContaining("call B");
    }

    private JsonNode judged(Path callB) {
        var read = callA(callB);
        JsonNode normalised = json.valueToTree(Normalisation.normalise(read));
        var printed = PromptFiles.answer(callB);
        JsonNode values =
                json.valueToTree(AmountNormalisation.normalise(printed, normalised, () -> LocalDate.of(2026, 11, 25)));
        return json.valueToTree(
                Assessment.amounts(printed, values, found(printed), read, normalised, Assessment.Thresholds.DEFAULT));
    }

    /** Every printed value found on the page, as on a document that carries text. */
    private tools.jackson.databind.node.ObjectNode found(JsonNode printed) {
        var places = json.createObjectNode();
        CallBValues.printed(printed)
                .keySet()
                .forEach(path -> places.putObject(path).put("status", "FOUND"));
        return places;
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
        return values(amounts, "{}");
    }

    private JsonNode values(String amounts, String computed) {
        return json.readTree("{\"amounts\": {" + amounts + "}, \"payment\": {}, \"computed\": " + computed + "}");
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
