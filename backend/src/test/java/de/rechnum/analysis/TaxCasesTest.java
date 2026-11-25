package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.List;
import java.util.function.Predicate;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The tax case as a hint (ADR 0050): one sample document for each case, each read as the analysis reads it, and made-up
 * answers for the cases no sample prints.
 */
class TaxCasesTest {

    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void readsReverseChargeFromItsNoteNoTaxAndASenderInTheEu() {
        var taxCase = sample(note("reverseCharge"));

        assertThat(taxCase.get("case").asString()).isEqualTo("REVERSE_CHARGE");
        assertThat(reasons(taxCase))
                .containsExactly(
                        "NOTE taxNotes.reverseCharge",
                        "NO_TAX_SHOWN amounts.tax",
                        "SENDER_IN_THE_EU sender.country NL");
    }

    // The same supplier with neither tax nor a note: the invoice does not say, the account assignment decides.
    @Test
    void leavesAnInvoiceWithoutTaxOrNoteUnclear() {
        var taxCase = sample(
                answer -> "€ 45.00".equals(answer.at("/amounts/gross/text").asString(null)));

        assertThat(taxCase.get("case").asString()).isEqualTo("UNCLEAR");
        assertThat(reasons(taxCase)).containsExactly("NO_TAX_SHOWN amounts.tax", "SENDER_IN_THE_EU sender.country NL");
    }

    @Test
    void readsTheOtherCasesFromTheirNotes() {
        assertThat(sample(note("intraCommunitySupply")).get("case").asString())
                .isEqualTo("INTRA_COMMUNITY_ACQUISITION");
        assertThat(sample(note("marginScheme")).get("case").asString()).isEqualTo("MARGIN_SCHEME");
        var smallBusiness = sample(note("smallBusiness").and(noTax()));
        assertThat(smallBusiness.get("case").asString()).isEqualTo("SMALL_BUSINESS");
        // A German tax number says the sender is in Germany.
        assertThat(reasons(smallBusiness)).contains("SENDER_IN_GERMANY sender.taxNumber DE");
    }

    // A small business that shows tax all the same: the note decides the case, and the reasons show both, for the
    // legal checks to judge.
    @Test
    void namesTheTaxShownBesideANoteThatSaysThereIsNone() {
        var taxCase = sample(note("smallBusiness").and(noTax().negate()));

        assertThat(taxCase.get("case").asString()).isEqualTo("SMALL_BUSINESS");
        assertThat(reasons(taxCase)).contains("TAX_SHOWN amounts.rates[0].tax");
    }

    @Test
    void readsARegularInvoiceWithItsRates() {
        var restaurant = sample(answer -> answer.at("/amounts/rates").size() == 2
                && "7 %".equals(answer.at("/amounts/rates/0/rate/text").asString(null)));

        assertThat(restaurant.get("case").asString()).isEqualTo("REGULAR");
        assertThat(restaurant.get("rates").valueStream().map(JsonNode::asString))
                .containsExactly("7", "19");
        assertThat(reasons(restaurant)).contains("TAX_SHOWN amounts.rates[0].tax", "SENDER_IN_GERMANY sender.vatId DE");
    }

    // Self-billing says who wrote the invoice, not how it is taxed.
    @Test
    void takesASelfBilledInvoiceByItsTax() {
        assertThat(sample(note("selfBilling")).get("case").asString()).isEqualTo("REGULAR");
    }

    @Test
    void leavesASenderOutsideTheEuWithoutTaxUnclear() {
        var taxCase =
                sample(answer -> "$".equals(answer.at("/amounts/currency/text").asString(null)));

        assertThat(taxCase.get("case").asString()).isEqualTo("UNCLEAR");
        assertThat(reasons(taxCase)).anyMatch(reason -> reason.startsWith("SENDER_OUTSIDE_THE_EU"));
    }

    @Test
    void readsTheCasesNoSamplePrints() {
        assertThat(made("exemption", "0.00", "DE").get("case").asString()).isEqualTo("EXEMPT");
        assertThat(made("triangularTrade", "0.00", "AT").get("case").asString()).isEqualTo("REVERSE_CHARGE");
        assertThat(made("travelServices", "0.00", "DE").get("case").asString()).isEqualTo("MARGIN_SCHEME");
        // A sender abroad charging its own country's tax: the invoice does not tell how it is booked here.
        assertThat(made(null, "20.00", "AT").get("case").asString()).isEqualTo("UNCLEAR");
        // Nothing tells where the sender is: taken as in Germany, as call A's reading takes it, and said so.
        var unknown = made(null, "19.00", null);
        assertThat(unknown.get("case").asString()).isEqualTo("REGULAR");
        assertThat(reasons(unknown)).contains("SENDER_UNKNOWN sender");
    }

    private JsonNode made(String note, String tax, String vatIdCountry) {
        var values = json.readTree("""
                {"amounts": {"rates": [{"rate": {"value": "19", "doubt": null}, "tax": {"value": "%s", "doubt": null}}],
                             "tax": {"value": "%s", "doubt": null}},
                 "taxNotes": {%s}}""".formatted(
                tax, tax, note == null ? "" : "\"" + note + "\": {\"value\": \"wie gedruckt\", \"doubt\": null}"));
        var normalised = json.readTree(
                vatIdCountry == null
                        ? "{\"sender\": {}}"
                        : "{\"sender\": {\"vatId\": {\"value\": \"" + vatIdCountry + "123456789\", \"doubt\": null}}}");
        return json.valueToTree(TaxCases.derive(values, normalised));
    }

    private JsonNode sample(Predicate<JsonNode> which) {
        var callB = PromptFiles.recordings(AmountReading.PROMPT, AmountReading.VERSION).stream()
                .filter(file -> which.test(PromptFiles.answer(file)))
                .findFirst()
                .orElseThrow(() -> new AssertionError("No sample's answer is of this kind"));
        var read = PromptFiles.answer(PromptFiles.recordings(DocumentReading.PROMPT, DocumentReading.VERSION).stream()
                .filter(file -> file.getFileName().equals(callB.getFileName()))
                .findFirst()
                .orElseThrow());
        JsonNode normalised = json.valueToTree(Normalisation.normalise(read));
        JsonNode values = json.valueToTree(
                AmountNormalisation.normalise(PromptFiles.answer(callB), normalised, () -> LocalDate.of(2026, 11, 25)));
        return values.get("taxCase");
    }

    private static Predicate<JsonNode> note(String note) {
        return answer -> answer.at("/taxNotes/" + note).isObject();
    }

    private static Predicate<JsonNode> noTax() {
        return answer -> answer.at("/amounts/tax").isNull()
                && answer.at("/amounts/rates")
                        .valueStream()
                        .allMatch(rate -> rate.at("/tax").isNull()
                                || rate.at("/tax/text").asString("").startsWith("0,00"));
    }

    private static List<String> reasons(JsonNode taxCase) {
        return taxCase.get("reasons")
                .valueStream()
                .map(reason -> (reason.get("reason").asString() + " "
                                + reason.get("field").asString() + " "
                                + reason.path("country").asString(""))
                        .strip())
                .toList();
    }
}
