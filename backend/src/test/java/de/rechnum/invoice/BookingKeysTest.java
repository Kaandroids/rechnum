package de.rechnum.invoice;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import org.junit.jupiter.api.Test;

/** Whether a person's booking key fits the invoice (ADR 0053): DATEV's three-digit tax keys. */
class BookingKeysTest {

    private static final Map<String, String> AT_19 = Map.of("positions[0].rate", "19");

    @Test
    void aRegularInvoiceTakesInputTaxOrNoneAtZeroPercent() {
        assertThat(BookingKeys.fits(false, "REGULAR", "19", "401")).isTrue();
        assertThat(BookingKeys.fits(false, "REGULAR", "7", "402")).isTrue();
        assertThat(BookingKeys.fits(false, "REGULAR", "19", "506")).isFalse();
        assertThat(BookingKeys.fits(false, "REGULAR", "19", null)).isFalse();
        assertThat(BookingKeys.fits(false, "REGULAR", "0", null)).isTrue();
        assertThat(BookingKeys.fits(false, "REGULAR", null, null)).isFalse();
        // A self-billing credit note is the organization's sale: output tax.
        assertThat(BookingKeys.fits(true, "REGULAR", "19", "101")).isTrue();
        assertThat(BookingKeys.fits(true, "REGULAR", "19", "401")).isFalse();
    }

    // Any § 13b key: only a person can tell construction from cleaning.
    @Test
    void aReverseChargeTakesAnyOfItsKeysAnAcquisitionItsOwn() {
        assertThat(BookingKeys.fits(false, "REVERSE_CHARGE", "19", "526")).isTrue();
        assertThat(BookingKeys.fits(false, "REVERSE_CHARGE", "19", "401")).isFalse();
        assertThat(BookingKeys.fits(false, "INTRA_COMMUNITY_ACQUISITION", "19", "701"))
                .isTrue();
        assertThat(BookingKeys.fits(false, "INTRA_COMMUNITY_ACQUISITION", "19", "506"))
                .isFalse();
    }

    @Test
    void noInputTaxTakesNoKeyAnUnclearCaseAny() {
        for (var taxCase : new String[] {"SMALL_BUSINESS", "EXEMPT", "MARGIN_SCHEME"}) {
            assertThat(BookingKeys.fits(false, taxCase, "19", null)).as(taxCase).isTrue();
            assertThat(BookingKeys.fits(false, taxCase, "19", "401"))
                    .as(taxCase)
                    .isFalse();
        }
        assertThat(BookingKeys.fits(false, "UNCLEAR", "19", "506")).isTrue();
        assertThat(BookingKeys.fits(false, null, "19", null)).isTrue();
    }

    // A rate that is no number tells nothing about whether a key is owed.
    @Test
    void aRateThatIsNoNumberLeavesNoKeyRight() {
        assertThat(BookingKeys.fits(false, "REGULAR", "neunzehn", null)).isTrue();
    }

    // An automatic account takes no key, and claims input tax itself: on an invoice without any, as the rule says.
    @Test
    void anAutomaticAccountTakesNoKeyAndNeedsInputTax() {
        assertThat(BookingKeys.doubts(AT_19, 0, "REGULAR", false, true, null)).isEmpty();
        assertThat(BookingKeys.doubts(AT_19, 0, "REGULAR", false, true, "401")).containsExactly("KEY_DOES_NOT_FIT");
        assertThat(BookingKeys.doubts(AT_19, 0, "SMALL_BUSINESS", false, true, null))
                .containsExactly("KEY_AUTOMATIC_WITHOUT_INPUT_TAX");
    }

    // A small business charges no VAT and deducts no input tax (§ 19 UStG, ADR 0066): its purchases and sales take no
    // key and no automatic account; the tax of a reverse charge it owes without deducting it, which no key says alone,
    // so it stays a person's to settle whatever key it has. An unclear tax case is judged as any.
    @Test
    void aSmallBusinessTakesNoKeyOfInputTax() {
        assertThat(BookingKeys.doubts(AT_19, 0, "REGULAR", true, false, null)).isEmpty();
        assertThat(BookingKeys.doubts(AT_19, 0, "REGULAR", true, false, "401")).containsExactly("KEY_SMALL_BUSINESS");
        assertThat(BookingKeys.doubts(AT_19, 0, "REGULAR", true, true, null)).containsExactly("KEY_SMALL_BUSINESS");
        assertThat(BookingKeys.doubts(AT_19, 0, "REVERSE_CHARGE", true, false, "506"))
                .containsExactly("KEY_SMALL_BUSINESS");
        assertThat(BookingKeys.doubts(AT_19, 0, "REVERSE_CHARGE", true, false, null))
                .containsExactly("KEY_SMALL_BUSINESS");
        assertThat(BookingKeys.doubts(AT_19, 0, "INTRA_COMMUNITY_ACQUISITION", true, false, "701"))
                .containsExactly("KEY_SMALL_BUSINESS");
        assertThat(BookingKeys.doubts(AT_19, 0, "SMALL_BUSINESS", true, false, null))
                .isEmpty();
        var credit = Map.of("document.kind", "GUTSCHRIFT", "positions[0].rate", "19");
        assertThat(BookingKeys.doubts(credit, 0, "REGULAR", true, false, null)).isEmpty();
        assertThat(BookingKeys.doubts(credit, 0, "REGULAR", true, false, "101")).containsExactly("KEY_SMALL_BUSINESS");
        assertThat(BookingKeys.doubts(credit, 0, "SMALL_BUSINESS", true, false, null))
                .isEmpty();
        assertThat(BookingKeys.doubts(AT_19, 0, null, true, false, "401")).isEmpty();
    }

    // As the assignment takes the invoice: its only rate for a position that prints none, its kind for the direction.
    @Test
    void aPositionWithoutARateTakesTheInvoicesOnlyOneAndACreditNoteOutputTax() {
        var atZero = Map.of("amounts.rates[0].rate", "0");
        assertThat(BookingKeys.doubts(atZero, 0, "REGULAR", false, false, null)).isEmpty();
        var twoRates = Map.of("amounts.rates[0].rate", "0", "amounts.rates[1].rate", "19");
        assertThat(BookingKeys.doubts(twoRates, 0, "REGULAR", false, false, null))
                .containsExactly("KEY_DOES_NOT_FIT");
        assertThat(BookingKeys.doubts(AT_19, 0, "REGULAR", false, false, "401")).isEmpty();
        var credit = Map.of("document.kind", "GUTSCHRIFT", "positions[0].rate", "19");
        assertThat(BookingKeys.doubts(credit, 0, "REGULAR", false, false, "101"))
                .isEmpty();
        assertThat(BookingKeys.doubts(credit, 0, "REGULAR", false, false, "401"))
                .containsExactly("KEY_DOES_NOT_FIT");
    }
}
