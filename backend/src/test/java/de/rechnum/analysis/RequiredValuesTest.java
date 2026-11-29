package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

// § 14 (4) UStG and § 33 UStDV as the assessment holds an invoice to them (ADR 0062).
class RequiredValuesTest {

    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void anInvoiceThatShowsEveryRequiredValueLacksNone() {
        assertThat(missing(read("RECHNUNG"), amounts("1190.00"))).isEmpty();
    }

    @Test
    void anInvoiceOver250EurosIsHeldToTheFullList() {
        var read = read("RECHNUNG");
        for (var field : List.of("recipient.name", "identity.invoiceNumber", "sender.vatId")) {
            ((ObjectNode) read.get(field.split("\\.")[0])).putNull(field.split("\\.")[1]);
        }
        var amounts = amounts("1190.00");
        values(amounts).remove("amounts.net");
        values(amounts).remove("amounts.tax");

        assertThat(missing(read, amounts))
                .containsExactly(
                        "recipient.name",
                        "sender.vatId",
                        "sender.taxNumber",
                        "identity.invoiceNumber",
                        "amounts.net",
                        "amounts.tax");
    }

    // Either the tax number or the VAT id: where neither is, both are where one belongs.
    @Test
    void theSuppliersTaxNumberOrVatIdIsRequired() {
        var read = read("RECHNUNG");
        ((ObjectNode) read.get("sender")).putNull("vatId");

        assertThat(missing(read, amounts("1190.00"))).containsExactly("sender.vatId", "sender.taxNumber");
        ((ObjectNode) read.get("sender")).set("taxNumber", printed("27/123/45678"));
        assertThat(missing(read, amounts("1190.00"))).isEmpty();
    }

    // Not every country has postcodes: abroad, name, street and city suffice, as the product owner decided.
    @Test
    void aPostcodeIsRequiredOnlyOfAnAddressInGermany() {
        var read = read("RECHNUNG");
        ((ObjectNode) read.get("sender")).putNull("postcode");
        ((ObjectNode) read.get("recipient")).putNull("postcode");
        assertThat(missing(read, amounts("1190.00"))).containsExactly("sender.postcode", "recipient.postcode");

        ((ObjectNode) read.get("sender")).set("country", printed("Irland"));
        ((ObjectNode) read.get("sender")).set("vatId", printed("IE6388047V"));
        ((ObjectNode) read.get("recipient")).set("country", printed("Österreich"));

        assertThat(missing(read, amounts("1190.00"))).isEmpty();
        // The street and the city still are.
        ((ObjectNode) read.get("sender")).putNull("city");
        assertThat(missing(read, amounts("1190.00"))).containsExactly("sender.city");
    }

    // § 33 UStDV: the supplier, the date, what was supplied, the gross amount and the rate are enough.
    @Test
    void anInvoiceOfAtMost250EurosNeedsOnlyTheShorterList() {
        var read = read("QUITTUNG");
        for (var field : List.of("name", "street", "postcode", "city")) {
            ((ObjectNode) read.get("recipient")).putNull(field);
        }
        ((ObjectNode) read.get("identity")).putNull("invoiceNumber");
        ((ObjectNode) read.get("sender")).putNull("vatId");
        var amounts = amounts("250.00");
        values(amounts).remove("amounts.net");
        values(amounts).remove("amounts.tax");

        assertThat(missing(read, amounts)).isEmpty();
        // One cent more, and the full list applies.
        assertThat(missing(read, amounts("250.01"))).contains("recipient.name", "identity.invoiceNumber");
    }

    // Information about the gross amount or the currency may be right (ADR 0062): a 49 euro receipt read with little
    // confidence, or whose total locate did not find, is still a small invoice.
    @Test
    void informationAboutTheGrossAmountKeepsTheShorterList() {
        var read = read("QUITTUNG");
        ((ObjectNode) read.get("recipient")).putNull("name");
        ((ObjectNode) read.get("identity")).putNull("invoiceNumber");
        for (var doubt : List.of("LOW_CONFIDENCE", "NOT_ON_THE_DOCUMENT")) {
            var gross = amounts("49.00");
            values(gross).get("amounts.gross").put("doubts", List.of(doubt));
            var currency = amounts("49.00");
            values(currency).get("amounts.currency").put("doubts", List.of(doubt));

            assertThat(missing(read, gross)).isEmpty();
            assertThat(missing(read, currency)).isEmpty();
        }
        // A gross amount that cannot be read, or a currency, holds the invoice to the full list (ADR 0063).
        var unreadable = amounts("49.00");
        values(unreadable).get("amounts.gross").put("doubts", List.of("NOT_AN_AMOUNT"));
        var unknown = amounts("49.00");
        values(unknown).get("amounts.currency").put("doubts", List.of("UNKNOWN_CURRENCY"));
        assertThat(missing(read, unreadable)).containsExactly("recipient.name", "identity.invoiceNumber");
        assertThat(missing(read, unknown)).containsExactly("recipient.name", "identity.invoiceNumber");
    }

    // A scanned receipt, or sums that do not add up, stop the invoice as findings of their own (ADR 0063): they do not
    // make its total unreadable, nor a 49 euro receipt one that lacks the full list's values.
    @Test
    void findingsOtherThanAnUnreadableTotalKeepTheShorterList() {
        var read = read("QUITTUNG");
        ((ObjectNode) read.get("recipient")).putNull("name");
        ((ObjectNode) read.get("identity")).putNull("invoiceNumber");
        for (var doubt : List.of(
                "PAGE_WITHOUT_TEXT",
                "NET_AND_TAX_ARE_NOT_GROSS",
                "POSITIONS_DO_NOT_ADD_UP",
                "NEGATIVE_ON_AN_INVOICE",
                "RATES_DO_NOT_ADD_UP")) {
            var amounts = amounts("49.00");
            values(amounts).get("amounts.gross").put("doubts", List.of(doubt));
            values(amounts).get("amounts.currency").put("doubts", List.of(doubt));

            assertThat(missing(read, amounts)).as(doubt).isEmpty();
        }
    }

    @Test
    void theShorterListStillAsksForItsValues() {
        var read = read("RECHNUNG");
        ((ObjectNode) read.get("sender")).putNull("city");
        ((ObjectNode) read.get("identity")).putNull("invoiceDate");
        var amounts = amounts("100.00");
        values(amounts).remove("supply.description");
        values(amounts).remove("amounts.rates[0].rate");

        assertThat(missing(read, amounts))
                .containsExactly("sender.city", "identity.invoiceDate", "supply.description", "amounts.rates[0].rate");
    }

    // § 33 sentence 3 UStDV: not for a reverse charge; and 250 euros are not 250 of another currency.
    @Test
    void aReverseChargeOrAnotherCurrencyIsHeldToTheFullList() {
        var read = read("RECHNUNG");
        ((ObjectNode) read.get("recipient")).putNull("name");
        var reverse = amounts("100.00");
        values(reverse).put("taxNotes.reverseCharge", printedValue("Steuerschuldnerschaft des Leistungsempfängers"));
        var dollars = amounts("100.00");
        values(dollars).put("amounts.currency", printedValue("USD"));

        assertThat(missing(read, reverse)).containsExactly("recipient.name");
        assertThat(missing(read, dollars)).containsExactly("recipient.name");
    }

    // A note why no tax is charged stands for the rate and the tax (§ 14 (4) Nr. 8 UStG).
    @Test
    void aNoteOfExemptionStandsForTheRateAndTheTax() {
        var amounts = amounts("1000.00");
        values(amounts).remove("amounts.tax");
        values(amounts).remove("amounts.rates[0].rate");
        values(amounts)
                .put("taxNotes.smallBusiness", printedValue("Gemäß § 19 UStG wird keine Umsatzsteuer berechnet."));

        assertThat(missing(read("RECHNUNG"), amounts)).isEmpty();
    }

    // Without tax, the one total such an invoice prints is the Entgelt: it is the net amount (§ 14 (4) Nr. 7 UStG).
    @Test
    void withoutTaxTheTotalPrintedIsTheNetAmount() {
        var amounts = amounts("1000.00");
        values(amounts).remove("amounts.net");
        values(amounts).remove("amounts.tax");
        values(amounts).remove("amounts.rates[0].rate");
        values(amounts)
                .put("taxNotes.smallBusiness", printedValue("Gemäß § 19 UStG wird keine Umsatzsteuer berechnet."));
        assertThat(missing(read("RECHNUNG"), amounts)).isEmpty();

        // With tax charged, the total is not the net amount.
        var taxed = amounts("1190.00");
        values(taxed).remove("amounts.net");
        assertThat(missing(read("RECHNUNG"), taxed)).containsExactly("amounts.net");
    }

    // An exemption on one position does not make the total of a taxed invoice its net amount (ADR 0063); a rate of
    // zero charges no tax.
    @Test
    void aTotalWithTaxChargedBesidesAnExemptionIsNotTheNetAmount() {
        var mixed = amounts("1190.00");
        values(mixed).remove("amounts.net");
        values(mixed).remove("amounts.tax");
        values(mixed).remove("amounts.rates[0].rate");
        values(mixed).put("taxNotes.exemption", printedValue("Steuerfrei nach § 4 Nr. 14 UStG"));
        values(mixed).put("positions[0].rate", printedValue("19"));
        values(mixed).put("positions[1].rate", printedValue("0"));
        assertThat(missing(read("RECHNUNG"), mixed)).containsExactly("amounts.net");

        var exempt = amounts("1000.00");
        values(exempt).remove("amounts.net");
        values(exempt).remove("amounts.tax");
        values(exempt).put("amounts.rates[0].rate", printedValue("0"));
        values(exempt).put("taxNotes.exemption", printedValue("Steuerfrei nach § 4 Nr. 14 UStG"));
        assertThat(missing(read("RECHNUNG"), exempt)).isEmpty();
    }

    // A position's description says what was supplied as well as a summary does.
    @Test
    void aPositionsDescriptionNamesWhatWasSupplied() {
        var amounts = amounts("1190.00");
        values(amounts).remove("supply.description");
        values(amounts).put("positions[0].description", printedValue("Toner schwarz"));

        assertThat(missing(read("RECHNUNG"), amounts)).isEmpty();
    }

    // Nr. 6 stops nothing (ADR 0062); a correction and a credit note are not held to the lists.
    @Test
    void theDateOfTheSupplyIsNotRequiredNorAreCorrectionsAndCreditNotesHeld() {
        var read = read("RECHNUNG");
        ((ObjectNode) read.get("identity")).putNull("deliveryDate");
        assertThat(missing(read, amounts("1190.00"))).isEmpty();

        var empty = amounts("1190.00");
        values(empty).clear();
        for (var kind : List.of("RECHNUNGSKORREKTUR", "GUTSCHRIFT")) {
            var other = read(kind);
            ((ObjectNode) other.get("sender")).putNull("name");
            assertThat(missing(other, empty)).isEmpty();
        }
    }

    // A value printed counts as there, readable or not: one that cannot be read is a doubt of its own.
    @Test
    void anUnreadableValueIsNotMissing() {
        var read = read("RECHNUNG");
        ((ObjectNode) read.get("identity")).set("invoiceDate", printed("Mitte November"));
        var amounts = amounts("1190.00");
        values(amounts).get("amounts.gross").put("doubts", List.of("NOT_AN_AMOUNT"));

        assertThat(missing(read, amounts)).isEmpty();
    }

    // Without call B's values, such as an invoice entered by hand without amounts, only call A's are asked for.
    @Test
    void withoutAmountsOnlyCallAsValuesAreAskedFor() {
        var read = read("RECHNUNG");
        ((ObjectNode) read.get("recipient")).putNull("city");

        assertThat(missing(read, null)).containsExactly("recipient.city");
    }

    // Normalised as in a run: where the sender and the recipient are.
    private List<String> missing(ObjectNode read, @Nullable Map<String, Object> amounts) {
        return RequiredValues.missing(read, json.valueToTree(Normalisation.normalise(read)), amounts);
    }

    private ObjectNode read(String kind) {
        var read = json.createObjectNode();
        read.putObject("document").putObject("kind").put("value", kind).put("confidence", 100);
        var identity = read.putObject("identity");
        identity.set("invoiceNumber", printed("RE-4711"));
        identity.set("invoiceDate", printed("16.11.2026"));
        identity.set("deliveryDate", printed("12.11.2026"));
        var sender = read.putObject("sender");
        sender.set("name", printed("Kaiser Bürobedarf GmbH"));
        sender.set("street", printed("Lindenstraße 4"));
        sender.set("postcode", printed("10969"));
        sender.set("city", printed("Berlin"));
        sender.set("vatId", printed("DE811111113"));
        sender.putNull("taxNumber");
        var recipient = read.putObject("recipient");
        recipient.set("name", printed("Muster GmbH"));
        recipient.set("street", printed("Hauptstraße 1"));
        recipient.set("postcode", printed("80331"));
        recipient.set("city", printed("München"));
        return read;
    }

    private ObjectNode printed(String text) {
        return json.createObjectNode().put("text", text).put("confidence", 100);
    }

    /** Call B's values as the assessment judged them, of an invoice at 19 % that prints every amount. */
    private static Map<String, Object> amounts(String gross) {
        var values = new LinkedHashMap<String, Map<String, Object>>();
        values.put("amounts.currency", printedValue("EUR"));
        values.put("amounts.rates[0].rate", printedValue("19"));
        values.put("amounts.net", printedValue("1000.00"));
        values.put("amounts.tax", printedValue("190.00"));
        values.put("amounts.gross", printedValue(gross));
        values.put("supply.description", printedValue("Büromaterial"));
        var amounts = new HashMap<String, Object>();
        amounts.put("values", values);
        return amounts;
    }

    private static Map<String, Object> printedValue(String value) {
        var judged = new HashMap<String, Object>();
        judged.put("confidence", 100);
        judged.put("doubts", List.of());
        judged.put("value", value);
        return judged;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Map<String, Object>> values(Map<String, Object> amounts) {
        return (Map<String, Map<String, Object>>) amounts.get("values");
    }
}
