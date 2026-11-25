package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.analysis.AmountNormalisation.NotAsCallBGivesIt;
import java.time.LocalDate;
import java.util.function.Predicate;
import java.util.function.Supplier;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Call B's values as data, and what code computes where the document leaves it out (ADR 0050): from the sample
 * documents' recorded answers, and from answers made up for cases no sample prints.
 */
class AmountNormalisationTest {

    private static final Supplier<LocalDate> NO_ARRIVAL = () -> {
        throw new AssertionError("The day of arrival is asked only for days that count from receipt");
    };

    private final JsonMapper json = JsonMapper.builder().build();
    private final JsonNode invoiceOf18November =
            json.readTree("{\"identity\": {\"invoiceDate\": {\"value\": \"2026-11-18\", \"doubt\": null}},"
                    + " \"service\": {\"date\": \"2026-11-20\", \"from\": null, \"to\": null}}");

    @Test
    void readsEverySampleAnswerWithoutFailing() {
        for (var recording : PromptFiles.recordings(AmountReading.PROMPT, AmountReading.VERSION)) {
            var values = normalise(PromptFiles.answer(recording));
            assertThat(values.has("computed")).as("%s", recording.getFileName()).isTrue();
        }
    }

    @Test
    void readsTheAmountsAndThePaymentOfAnInvoiceWithACashDiscount() {
        var values = normalise(sample(answer -> "2 %".equals(text(answer, "/payment/discountRate"))));

        assertThat(value(values, "/amounts/currency")).isEqualTo("EUR");
        assertThat(value(values, "/amounts/rates/0/rate")).isEqualTo("19");
        assertThat(value(values, "/amounts/net")).isEqualTo("1242.90");
        assertThat(value(values, "/amounts/tax")).isEqualTo("236.15");
        assertThat(value(values, "/amounts/gross")).isEqualTo("1479.05");
        assertThat(value(values, "/payment/dueDate")).isEqualTo("2026-12-18");
        assertThat(value(values, "/payment/discountDate")).isEqualTo("2026-11-28");
        assertThat(value(values, "/payment/iban")).isEqualTo("DE89370400440532013000");
        assertThat(value(values, "/payment/bic")).isEqualTo("COBADEFFXXX");
        assertThat(values.at("/payment/method").asString()).isEqualTo("TRANSFER");
        // Computed, with its rule and what it comes from.
        assertThat(value(values, "/payment/discountAmount")).isEqualTo("29.58");
        assertThat(values.at("/computed/payment.discountAmount/rule").asString())
                .isEqualTo("DISCOUNT_OF_TOTAL");
        assertThat(values.at("/computed/payment.discountAmount/from")
                        .valueStream()
                        .map(JsonNode::asString))
                .containsExactly("payment.discountRate", "amounts.gross");
        // What is printed is not computed.
        assertThat(values.at("/computed/amounts.tax").isMissingNode()).isTrue();
    }

    // Advances are kept as the positive amounts taken off, whatever sign the document prints.
    @Test
    void keepsTheAdvancesOfAFinalInvoicePositive() {
        var values = normalise(sample(answer -> answer.at("/amounts/advances").size() == 2));

        assertThat(value(values, "/amounts/advances/0/gross")).isEqualTo("9520.00");
        assertThat(value(values, "/amounts/advances/1/gross")).isEqualTo("7140.00");
        assertThat(value(values, "/amounts/payable")).isEqualTo("4760.00");
    }

    @Test
    void computesWhatAFinalInvoiceLeavesToPay() {
        var values =
                normalise(answer("""
                "rates": [], "net": null, "tax": null, "gross": %s,
                "advances": [{"description": null, "net": %s, "tax": %s, "gross": null}], "payable": null""".formatted(printed("21.420,00 €"), printed("8.000,00 €"), printed("-1.520,00 €"))));

        assertThat(value(values, "/amounts/payable")).isEqualTo("11900.00");
        assertThat(values.at("/computed/amounts.payable/rule").asString()).isEqualTo("GROSS_LESS_ADVANCES");
    }

    // § 33 UStDV: a receipt may print only the gross amount and the rate.
    @Test
    void computesTheTaxInAGrossAmountFromItsRate() {
        var values = normalise(answer("""
                "rates": [{"rate": %s, "net": null, "tax": null, "itemLines": 1}],
                "net": null, "tax": null, "gross": %s, "advances": [], "payable": null""".formatted(printed("19 %"), printed("74,00"))));

        assertThat(value(values, "/amounts/tax")).isEqualTo("11.82");
        assertThat(value(values, "/amounts/net")).isEqualTo("62.18");
        assertThat(value(values, "/amounts/rates/0/tax")).isEqualTo("11.82");
        assertThat(values.at("/computed/amounts.tax/rule").asString()).isEqualTo("TAX_IN_GROSS");
        assertThat(values.at("/computed/amounts.tax/from").valueStream().map(JsonNode::asString))
                .containsExactly("amounts.gross", "amounts.rates[0].rate");
    }

    // A net amount printed for the rate is kept, and not replaced by one computed from the gross amount: if the two do
    // not fit, the checks are to see it.
    @Test
    void keepsANetAmountPrintedForTheRate() {
        var values = normalise(answer("""
                "rates": [{"rate": %s, "net": %s, "tax": null, "itemLines": 1}],
                "net": null, "tax": null, "gross": %s, "advances": [], "payable": null""".formatted(printed("19 %"), printed("10,00 €"), printed("12,00 €"))));

        assertThat(value(values, "/amounts/rates/0/net")).isEqualTo("10.00");
        assertThat(values.at("/computed/amounts.rates[0].net").isMissingNode()).isTrue();
        assertThat(value(values, "/amounts/rates/0/tax")).isEqualTo("1.90");
    }

    // Nothing is computed from a doubtful value: what it gave would only look sure.
    @Test
    void computesNothingFromADoubtfulValue() {
        var values = normalise(answer("""
                "rates": [{"rate": %s, "net": null, "tax": null, "itemLines": 1}],
                "net": null, "tax": null, "gross": %s, "advances": [], "payable": null""".formatted(printed("19 %"), printed("1.234"))));

        assertThat(values.at("/amounts/gross/doubt").asString()).isEqualTo("AMBIGUOUS_AMOUNT");
        assertThat(values.at("/amounts/tax").isNull()).isTrue();
        assertThat(values.at("/computed").size()).isZero();
    }

    @Test
    void addsTheTaxesOfSeveralRatesWhereNoTotalIsPrinted() {
        var values = normalise(sample(answer -> answer.at("/amounts/rates").size() == 2
                && answer.at("/amounts/tax").isNull()
                && "4,95 €".equals(text(answer, "/amounts/rates/1/net"))));

        assertThat(value(values, "/amounts/tax")).isEqualTo("12.76");
        assertThat(values.at("/computed/amounts.tax/rule").asString()).isEqualTo("SUM_OF_RATES");
    }

    // A rate of 0 % printed with its net amount and no tax: none, as a number to add up.
    @Test
    void givesARateOfNoTaxItsTaxOfNothing() {
        var values = normalise(
                sample(answer -> answer.at("/taxNotes/intraCommunitySupply").isObject()));

        assertThat(value(values, "/amounts/rates/0/rate")).isEqualTo("0");
        assertThat(value(values, "/amounts/rates/0/tax")).isEqualTo("0.00");
        assertThat(value(values, "/amounts/tax")).isEqualTo("0.00");
        assertThat(value(values, "/taxNotes/intraCommunitySupply")).contains("innergemeinschaftliche Lieferung");
    }

    // Net and gross without tax: the rate they imply, for the checks to judge.
    @Test
    void findsTheRateNetAndGrossImply() {
        var values = normalise(answer("""
                "rates": [], "net": %s, "tax": null, "gross": %s, "advances": [], "payable": null""".formatted(printed("1.000,00 €"), printed("1.190,00 €"))));

        assertThat(value(values, "/amounts/rates/0/rate")).isEqualTo("19");
        assertThat(value(values, "/amounts/tax")).isEqualTo("190.00");
        assertThat(values.at("/computed/amounts.rates[0].rate/rule").asString()).isEqualTo("IMPLIED_BY_NET_AND_GROSS");
        // Its net and tax are the totals: computed, so they are not looked for on the document.
        assertThat(values.at("/computed/amounts.rates[0].net/rule").asString()).isEqualTo("THE_ONLY_RATE");
        assertThat(values.at("/computed/amounts.rates[0].tax/rule").asString()).isEqualTo("GROSS_LESS_NET");
    }

    @Test
    void countsDaysFromWhatTheDocumentNames() {
        assertThat(value(normalise(payment("INVOICE_DATE")), "/payment/dueDate"))
                .isEqualTo("2026-12-02");
        assertThat(value(normalise(payment("DELIVERY")), "/payment/dueDate")).isEqualTo("2026-12-04");
        var fromReceipt = AmountNormalisation.normalise(
                json.readTree(payment("RECEIPT")), invoiceOf18November, () -> LocalDate.of(2026, 11, 25));
        var values = json.valueToTree(fromReceipt);
        assertThat(((JsonNode) values).at("/payment/dueDate/value").asString()).isEqualTo("2026-12-09");
        assertThat(((JsonNode) values).at("/computed/payment.dueDate/rule").asString())
                .isEqualTo("DAYS_FROM_RECEIPT");
    }

    // A misread year gives a doubtful invoice date: days are not counted from it.
    @Test
    void countsNoDaysFromADoubtfulInvoiceDate() {
        var misread = json.readTree("{\"identity\": {\"invoiceDate\": {\"value\": \"2206-11-18\","
                + " \"doubt\": \"IMPLAUSIBLE_DATE\"}}, \"service\": {}}");

        JsonNode values = json.valueToTree(
                AmountNormalisation.normalise(json.readTree(payment("INVOICE_DATE")), misread, NO_ARRIVAL));

        assertThat(values.at("/payment/dueDate").isNull()).isTrue();
        assertThat(values.at("/payment/dueDays/value").asString()).isEqualTo("14");
    }

    @Test
    void doubtsWhatTheSamplesPrintWrongOrAmbiguously() {
        var wrongIban = normalise(sample(answer -> text(answer, "/payment/iban").endsWith("0130 01")));
        assertThat(wrongIban.at("/payment/iban/doubt").asString()).isEqualTo("IBAN_CHECK_DIGITS");
        var dollars = normalise(sample(answer -> "$".equals(text(answer, "/amounts/currency"))));
        assertThat(dollars.at("/amounts/currency/doubt").asString()).isEqualTo("AMBIGUOUS_CURRENCY");
    }

    // The sign the total is printed with tells the currency where call B gave none.
    @Test
    void takesTheCurrencyFromTheTotalWhereNoneIsGiven() {
        var values = normalise(answer("""
                "rates": [], "net": null, "tax": null, "gross": %s, "advances": [], "payable": null""".formatted(printed("€ 45.00"))));

        assertThat(value(values, "/amounts/currency")).isEqualTo("EUR");
        assertThat(values.at("/computed/amounts.currency/rule").asString()).isEqualTo("CURRENCY_OF_THE_TOTAL");
    }

    @Test
    void refusesAnAnswerNotBuiltAsCallBsSchemaSays() {
        assertThatThrownBy(() -> AmountNormalisation.normalise(
                        json.readTree("{\"amounts\": {}, \"payment\": 7}"), invoiceOf18November, NO_ARRIVAL))
                .isInstanceOf(NotAsCallBGivesIt.class);
    }

    private JsonNode normalise(String answer) {
        return normalise(json.readTree(answer));
    }

    private JsonNode normalise(JsonNode answer) {
        return json.valueToTree(AmountNormalisation.normalise(answer, invoiceOf18November, NO_ARRIVAL));
    }

    private JsonNode sample(Predicate<JsonNode> which) {
        return PromptFiles.recordings(AmountReading.PROMPT, AmountReading.VERSION).stream()
                .map(PromptFiles::answer)
                .filter(which)
                .findFirst()
                .orElseThrow(() -> new AssertionError("No sample's answer is of this kind"));
    }

    private static String value(JsonNode values, String pointer) {
        var value = values.at(pointer + "/value");
        assertThat(values.at(pointer + "/doubt").isNull())
                .as("%s is not doubtful", pointer)
                .isTrue();
        return value.asString();
    }

    private static String text(JsonNode answer, String pointer) {
        return answer.at(pointer + "/text").asString("");
    }

    private static String printed(String text) {
        return "{\"text\": \"%s\", \"page\": 1, \"label\": null, \"confidence\": 95}".formatted(text);
    }

    /** An answer with these amounts and nothing else printed. */
    private static String answer(String amounts) {
        return """
                {"amounts": {"currency": null, %s},
                 "payment": {"dueDate": null, "dueDays": null, "daysFrom": "NOT_PRINTED", "discountRate": null,
                             "discountDate": null, "discountDays": null,
                             "method": {"value": "NOT_PRINTED", "evidence": null},
                             "paid": {"value": "OPEN", "evidence": null}, "iban": null, "bic": null,
                             "reference": null},
                 "taxNotes": {}, "supply": {"description": null}}""".formatted(amounts);
    }

    /** An answer that says the invoice is due in 14 days, counted from this. */
    private static String payment(String daysFrom) {
        return answer(
                        "\"rates\": [], \"net\": null, \"tax\": null, \"gross\": null, \"advances\": [], \"payable\": null")
                .replace("\"dueDays\": null", "\"dueDays\": " + printed("14 Tagen"))
                .replace("\"daysFrom\": \"NOT_PRINTED\"", "\"daysFrom\": \"" + daysFrom + "\"");
    }
}
