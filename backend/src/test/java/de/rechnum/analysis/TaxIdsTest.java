package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.analysis.Normalised.Doubt;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class TaxIdsTest {

    @ParameterizedTest
    @CsvSource({
        "DE811111113, DE811111113",
        "DE 811 111 113, DE811111113",
        "de811111113, DE811111113",
        "DE-811.111.113, DE811111113",
        // No-break spaces between the groups, as typeset documents have them.
        "DE\u00A0811\u00A0111\u00A0113, DE811111113",
        "DE123456788, DE123456788",
        "ATU12345678, ATU12345678",
        "AT U 12345678, ATU12345678",
        "NL123456789B01, NL123456789B01",
        "FR12345678901, FR12345678901",
        "FRXX123456789, FRXX123456789",
        "IT12345678901, IT12345678901",
        "PL1234567890, PL1234567890",
        "EL123456789, EL123456789",
        "GR123456789, EL123456789",
        "IE1234567T, IE1234567T",
        "XI123456789, XI123456789"
    })
    void aVatIdIsWrittenWithoutSpacesInCapitals(String printed, String value) {
        assertThat(TaxIds.vatId(printed)).isEqualTo(Normalised.of(value));
    }

    // Each kept as far as it could be read, so a person sees what was printed, with the reason it is in doubt.
    @ParameterizedTest
    @CsvSource({
        // One digit off: the check digit no longer fits.
        "DE811111114, DE811111114, VAT_ID_CHECK_DIGIT",
        "DE123456789, DE123456789, VAT_ID_CHECK_DIGIT",
        "DE81111111, DE81111111, NOT_A_VAT_ID",
        "DE8111111133, DE8111111133, NOT_A_VAT_ID",
        "ATU1234567, ATU1234567, NOT_A_VAT_ID",
        "AT12345678, AT12345678, NOT_A_VAT_ID",
        "811111113, 811111113, NOT_A_VAT_ID",
        "12/345/67890, 1234567890, NOT_A_VAT_ID",
        "D, D, NOT_A_VAT_ID",
        // Real numbers of countries outside the EU, whose build rechnum does not know.
        "GB123456789, GB123456789, VAT_ID_OF_UNKNOWN_COUNTRY",
        "CHE-123.456.789, CHE123456789, VAT_ID_OF_UNKNOWN_COUNTRY"
    })
    void aVatIdThatIsNotBuiltAsOneIsInDoubt(String printed, String value, Doubt doubt) {
        assertThat(TaxIds.vatId(printed)).isEqualTo(Normalised.doubtful(value, doubt));
    }

    // The tax offices of the states print them with different separators; the federal notation has 13 digits.
    @ParameterizedTest
    @CsvSource({
        "37/123/45678, 3712345678",
        "12/345/67890, 1234567890",
        "123/456/78901, 12345678901",
        "21 815 08150, 2181508150",
        "21\u00A0815\u00A008150, 2181508150",
        "151/815/08156, 15181508156",
        "2893081508152, 2893081508152"
    })
    void aTaxNumberIsWrittenAsItsDigits(String printed, String value) {
        assertThat(TaxIds.taxNumber(printed)).isEqualTo(Normalised.of(value));
    }

    @ParameterizedTest
    @CsvSource({"12/345/6789, 123456789", "DE811111113, DE811111113", "123456789012, 123456789012", "St.-Nr., StNr"})
    void whatIsNoTaxNumberIsInDoubt(String printed, String value) {
        assertThat(TaxIds.taxNumber(printed)).isEqualTo(Normalised.doubtful(value, Doubt.NOT_A_TAX_NUMBER));
    }
}
