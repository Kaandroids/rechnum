package de.rechnum.invoice;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** Whether a person's booking key fits the invoice (ADR 0053): DATEV's three-digit tax keys. */
class BookingKeysTest {

    @Test
    void aRegularInvoiceTakesInputTaxOrNoneAtZeroPercent() {
        assertThat(BookingKeys.fits(false, "REGULAR", false, "19", "401")).isTrue();
        assertThat(BookingKeys.fits(false, "REGULAR", false, "7", "402")).isTrue();
        assertThat(BookingKeys.fits(false, "REGULAR", false, "19", "506")).isFalse();
        assertThat(BookingKeys.fits(false, "REGULAR", false, "19", null)).isFalse();
        assertThat(BookingKeys.fits(false, "REGULAR", false, "0", null)).isTrue();
        assertThat(BookingKeys.fits(false, "REGULAR", false, null, null)).isFalse();
        // A self-billing credit note is the organization's sale: output tax.
        assertThat(BookingKeys.fits(true, "REGULAR", false, "19", "101")).isTrue();
        assertThat(BookingKeys.fits(true, "REGULAR", false, "19", "401")).isFalse();
    }

    // Any § 13b key: only a person can tell construction from cleaning.
    @Test
    void aReverseChargeTakesAnyOfItsKeysAnAcquisitionItsOwn() {
        assertThat(BookingKeys.fits(false, "REVERSE_CHARGE", false, "19", "526"))
                .isTrue();
        assertThat(BookingKeys.fits(false, "REVERSE_CHARGE", false, "19", "401"))
                .isFalse();
        assertThat(BookingKeys.fits(false, "INTRA_COMMUNITY_ACQUISITION", false, "19", "701"))
                .isTrue();
        assertThat(BookingKeys.fits(false, "INTRA_COMMUNITY_ACQUISITION", false, "19", "506"))
                .isFalse();
    }

    @Test
    void noInputTaxOrAnAutomaticAccountTakesNoKeyAnUnclearCaseAny() {
        for (var taxCase : new String[] {"SMALL_BUSINESS", "EXEMPT", "MARGIN_SCHEME"}) {
            assertThat(BookingKeys.fits(false, taxCase, false, "19", null))
                    .as(taxCase)
                    .isTrue();
            assertThat(BookingKeys.fits(false, taxCase, false, "19", "401"))
                    .as(taxCase)
                    .isFalse();
        }
        assertThat(BookingKeys.fits(false, "REGULAR", true, "19", null)).isTrue();
        assertThat(BookingKeys.fits(false, "REGULAR", true, "19", "401")).isFalse();
        assertThat(BookingKeys.fits(false, "UNCLEAR", false, "19", "506")).isTrue();
        assertThat(BookingKeys.fits(false, null, false, "19", null)).isTrue();
    }

    // A rate that is no number tells nothing about whether a key is owed.
    @Test
    void aRateThatIsNoNumberLeavesNoKeyRight() {
        assertThat(BookingKeys.fits(false, "REGULAR", false, "neunzehn", null)).isTrue();
    }
}
