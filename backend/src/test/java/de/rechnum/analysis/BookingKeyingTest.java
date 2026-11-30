package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.analysis.LinesOfBusinessSettings.LinesOfBusiness;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;

/**
 * The booking key by rule (ADR 0053): DATEV's three-digit tax keys (Steuerschlüssel-Tabelle 2027, Dok.-Nr. 0907055),
 * from the tax case, where the sender is, the rate and the account; no model.
 */
class BookingKeyingTest {

    @Test
    void aRegularInvoiceTakesTheInputTaxOfItsRate() {
        assertThat(key(incoming("REGULAR", "SENDER_IN_GERMANY"), "19")).isEqualTo(keyed("401"));
        assertThat(key(incoming("REGULAR", "SENDER_IN_GERMANY"), "7.00")).isEqualTo(keyed("402"));
        // Nothing to claim at 0 %: no key, and nothing doubtful about it.
        assertThat(key(incoming("REGULAR", "SENDER_IN_GERMANY"), "0")).isEqualTo(keyed(null));
        // A rate DATEV keys only for other years or countries: none, for a person to set.
        assertThat(key(incoming("REGULAR", "SENDER_IN_GERMANY"), "16")).isEqualTo(keyed(null, "KEY_NOT_DERIVED"));
    }

    // A single-rate invoice often prints its rate in the totals alone: a position without one is taxed at it.
    @Test
    void aPositionWithoutARateTakesTheInvoicesOnlyOne() {
        var taken = taken(InvoiceTaking.INCOMING, "REGULAR", "SENDER_IN_GERMANY", "7");

        assertThat(BookingKeying.key(taken, chosen("4930", false), Map.of())).isEqualTo(keyed("402"));
        // Its own rate, where it prints one, goes first.
        assertThat(BookingKeying.key(taken, chosen("4930", false), Map.of("rate", "19")))
                .isEqualTo(keyed("401"));
        assertThat(key(incoming("REGULAR", "SENDER_IN_GERMANY"), null)).isEqualTo(keyed(null, "KEY_NOT_DERIVED"));
    }

    // An automatic account claims input tax itself: on an invoice without any, that is a doubt.
    @Test
    void anAutomaticAccountOnAnInvoiceWithoutInputTaxIsADoubt() {
        for (var taxCase : List.of("SMALL_BUSINESS", "EXEMPT", "MARGIN_SCHEME")) {
            assertThat(BookingKeying.key(incoming(taxCase, "SENDER_IN_GERMANY"), chosen("3400", true), Map.of()))
                    .as(taxCase)
                    .isEqualTo(keyed(null, "KEY_AUTOMATIC_WITHOUT_INPUT_TAX"));
        }
    }

    // A small business deducts no input tax (§ 19 UStG, #519): an invoice to it is booked gross, without a key; an
    // automatic account would claim some; the tax of a reverse charge or an acquisition it owes without deducting it,
    // which no key says alone, so a person sets it.
    @Test
    void anInvoiceToASmallBusinessTakesNoKeyOfInputTax() {
        assertThat(BookingKeying.key(
                        smallBusiness(incoming("REGULAR", "SENDER_IN_GERMANY")),
                        chosen("4930", false),
                        Map.of("rate", "19")))
                .isEqualTo(keyed(null));
        assertThat(BookingKeying.key(
                        smallBusiness(incoming("REGULAR", "SENDER_IN_GERMANY")),
                        chosen("3400", true),
                        Map.of("rate", "19")))
                .isEqualTo(keyed(null, "KEY_SMALL_BUSINESS"));
        for (var taxCase : List.of("REVERSE_CHARGE", "INTRA_COMMUNITY_ACQUISITION")) {
            assertThat(BookingKeying.key(
                            smallBusiness(incoming(taxCase, "SENDER_IN_THE_EU")),
                            chosen("4930", false),
                            Map.of("rate", "19")))
                    .as(taxCase)
                    .isEqualTo(keyed(null, "KEY_SMALL_BUSINESS"));
        }
        assertThat(BookingKeying.key(smallBusiness(incoming(null, null)), chosen("4930", false), Map.of("rate", "19")))
                .isEqualTo(keyed(null, "KEY_TAX_CASE_UNCLEAR"));
        assertThat(BookingKeying.key(
                        smallBusiness(incoming("UNCLEAR", null)), chosen("4930", false), Map.of("rate", "19")))
                .isEqualTo(keyed(null, "KEY_TAX_CASE_UNCLEAR"));
        // Its sales, on a self-billing credit note, charge no VAT either: no key, and an automatic revenue account
        // would compute output tax.
        assertThat(BookingKeying.key(
                        smallBusiness(taken(InvoiceTaking.OUTGOING, "SMALL_BUSINESS", "SENDER_IN_GERMANY")),
                        chosen("8195", false),
                        Map.of()))
                .isEqualTo(keyed(null));
        assertThat(BookingKeying.key(
                        smallBusiness(taken(InvoiceTaking.OUTGOING, "REGULAR", "SENDER_IN_GERMANY")),
                        chosen("8400", true),
                        Map.of("rate", "19")))
                .isEqualTo(keyed(null, "KEY_SMALL_BUSINESS"));
    }

    // An automatic account computes its tax itself; a position without an account has nothing to key.
    @Test
    void anAutomaticAccountOrNoneTakesNoKey() {
        var taken = incoming("REGULAR", "SENDER_IN_GERMANY");

        assertThat(BookingKeying.key(taken, chosen("3400", true), Map.of("rate", "19")))
                .isEqualTo(keyed(null));
        assertThat(BookingKeying.key(taken, chosen(null, false), Map.of("rate", "19")))
                .isEqualTo(keyed(null));
    }

    // Where the sender is tells which § 13b case it is when it is abroad; at home the kind of service would, which no
    // rule can tell: the general key, for a person to make it the right one.
    @Test
    void aReverseChargeIsKeyedByWhereTheSenderIs() {
        assertThat(key(incoming("REVERSE_CHARGE", "SENDER_IN_THE_EU"), "19")).isEqualTo(keyed("506"));
        assertThat(key(incoming("REVERSE_CHARGE", "SENDER_IN_THE_EU"), "7")).isEqualTo(keyed("507"));
        assertThat(key(incoming("REVERSE_CHARGE", "SENDER_OUTSIDE_THE_EU"), "19"))
                .isEqualTo(keyed("511"));
        assertThat(key(incoming("REVERSE_CHARGE", "SENDER_OUTSIDE_THE_EU"), "7"))
                .isEqualTo(keyed("512"));
        assertThat(key(incoming("REVERSE_CHARGE", "SENDER_IN_GERMANY"), "19"))
                .isEqualTo(keyed("501", "KEY_REVERSE_CHARGE_KIND"));
        assertThat(key(incoming("REVERSE_CHARGE", null), "7")).isEqualTo(keyed("502", "KEY_REVERSE_CHARGE_KIND"));
        // Nothing tells where the sender is: the same, as only a person can tell.
        assertThat(key(incoming("REVERSE_CHARGE", "SENDER_UNKNOWN"), "19"))
                .isEqualTo(keyed("501", "KEY_REVERSE_CHARGE_KIND"));
    }

    // Such an invoice often prints no rate: the standard one, said to be assumed.
    @Test
    void aRateNotPrintedIsAssumedStandard() {
        assertThat(key(incoming("REVERSE_CHARGE", "SENDER_IN_THE_EU"), null))
                .isEqualTo(keyed("506", "KEY_RATE_ASSUMED"));
        // As one that prints 0 %, as such an invoice often does: the German rate is not on it.
        assertThat(key(incoming("REVERSE_CHARGE", "SENDER_IN_THE_EU"), "0"))
                .isEqualTo(keyed("506", "KEY_RATE_ASSUMED"));
        assertThat(key(incoming("INTRA_COMMUNITY_ACQUISITION", "SENDER_IN_THE_EU"), "19"))
                .isEqualTo(keyed("701"));
        assertThat(key(incoming("INTRA_COMMUNITY_ACQUISITION", "SENDER_IN_THE_EU"), "7"))
                .isEqualTo(keyed("702"));
        assertThat(key(incoming("INTRA_COMMUNITY_ACQUISITION", "SENDER_IN_THE_EU"), "kein"))
                .isEqualTo(keyed("701", "KEY_RATE_ASSUMED"));
    }

    // No input tax to claim: no key, and nothing doubtful; a case nothing tells is left to a person.
    @Test
    void anInvoiceWithoutInputTaxTakesNoKeyAnUnclearOneADoubt() {
        for (var taxCase : List.of("SMALL_BUSINESS", "EXEMPT", "MARGIN_SCHEME")) {
            assertThat(key(incoming(taxCase, "SENDER_IN_GERMANY"), "19"))
                    .as(taxCase)
                    .isEqualTo(keyed(null));
        }
        assertThat(key(incoming("UNCLEAR", "SENDER_IN_THE_EU"), "19")).isEqualTo(keyed(null, "KEY_TAX_CASE_UNCLEAR"));
        assertThat(key(incoming(null, null), "19")).isEqualTo(keyed(null, "KEY_TAX_CASE_UNCLEAR"));
    }

    // A self-billing credit note is the organization's sale: output tax.
    @Test
    void anOutgoingInvoiceTakesTheOutputTaxOfItsRate() {
        assertThat(key(taken(InvoiceTaking.OUTGOING, "REGULAR", "SENDER_IN_GERMANY"), "19"))
                .isEqualTo(keyed("101"));
        assertThat(key(taken(InvoiceTaking.OUTGOING, "REGULAR", "SENDER_IN_GERMANY"), "7"))
                .isEqualTo(keyed("102"));
        assertThat(key(taken(InvoiceTaking.OUTGOING, "UNCLEAR", null), "19")).isEqualTo(keyed(null, "KEY_NOT_DERIVED"));
    }

    private static BookingKeying.Keyed key(InvoiceTaking.Taken taken, @Nullable String rate) {
        return BookingKeying.key(taken, chosen("4930", false), rate == null ? Map.of() : Map.of("rate", rate));
    }

    private static BookingKeying.Keyed keyed(@Nullable String key, String... doubts) {
        return new BookingKeying.Keyed(0, key, List.of(doubts));
    }

    private static AccountChoosing.Chosen chosen(@Nullable String account, boolean automatic) {
        return new AccountChoosing.Chosen(0, account, 90, "Grund.", false, true, automatic);
    }

    private static InvoiceTaking.Taken incoming(@Nullable String taxCase, @Nullable String senderPlace) {
        return taken(InvoiceTaking.INCOMING, taxCase, senderPlace);
    }

    private static InvoiceTaking.Taken taken(String direction, @Nullable String taxCase, @Nullable String senderPlace) {
        return taken(direction, taxCase, senderPlace, null);
    }

    private static InvoiceTaking.Taken taken(
            String direction, @Nullable String taxCase, @Nullable String senderPlace, @Nullable String onlyRate) {
        return new InvoiceTaking.Taken(
                UUID.randomUUID(),
                direction,
                "RECHNUNG",
                "Kaiser Bürobedarf GmbH",
                null,
                taxCase,
                senderPlace,
                onlyRate,
                "NET",
                new ChartSettings.OrganizationChart(ChartSettings.Chart.SKR03, null),
                new LinesOfBusiness(List.of(), null),
                false,
                List.of());
    }

    private static InvoiceTaking.Taken smallBusiness(InvoiceTaking.Taken taken) {
        return new InvoiceTaking.Taken(
                taken.invoice(),
                taken.direction(),
                taken.kind(),
                taken.counterparty(),
                taken.counterpartyVatId(),
                taken.taxCase(),
                taken.senderPlace(),
                taken.onlyRate(),
                taken.amountsAre(),
                taken.chart(),
                taken.linesOfBusiness(),
                true,
                taken.positions());
    }
}
