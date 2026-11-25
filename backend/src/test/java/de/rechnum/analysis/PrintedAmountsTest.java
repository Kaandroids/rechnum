package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.analysis.Normalised.Doubt;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

/** Amounts, rates, currencies, days and bank details as invoices print them (ADR 0050). */
class PrintedAmountsTest {

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {
                "1.479,05 €|1479.05",
                "-76,16 €|-76.16",
                "-€76,16|-76.16",
                "- € 76,16|-76.16",
                "-$1,152.00|-1152.00",
                "Fr. 12.50|12.50",
                "100,00EUR|100.00",
                "−9.520,00 €|-9520.00",
                "50,00-|-50.00",
                "(12,00)|-12.00",
                "$ 1,152.00|1152.00",
                "€ 410.00|410.00",
                "410.00|410.00",
                "74,00|74.00",
                "1 234,56 €|1234.56",
                "1 234,56 EUR|1234.56",
                "1.234.567,89|1234567.89",
                "1,234,567|1234567.00",
                "18.000,00 €|18000.00",
                "12,5|12.50",
                "1234|1234.00"
            })
    void readsAnAmountInEveryNotation(String printed, String value) {
        assertThat(PrintedAmounts.amount(printed)).isEqualTo(Normalised.of(value));
    }

    // A thousand in German, one and a bit in English: not guessed.
    @ParameterizedTest
    @ValueSource(strings = {"1.234", "1,234", "0,945 €", "1,234.567"})
    void doubtsAnAmountThatReadsTwoWays(String printed) {
        assertThat(PrintedAmounts.amount(printed)).isEqualTo(Normalised.doubtful(null, Doubt.AMBIGUOUS_AMOUNT));
    }

    @ParameterizedTest
    @ValueSource(strings = {"siehe Anlage", "€", "12,34,56,78.9.1", "1.234.56", "1,234,56"})
    void doubtsWhatIsNoAmount(String printed) {
        assertThat(PrintedAmounts.amount(printed)).isEqualTo(Normalised.doubtful(null, Doubt.NOT_AN_AMOUNT));
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {"19 %|19", "7%|7", "5,5 %|5.5", "0 %|0", "19,00%|19", "USt 16 %|16", "19|19", "7,0|7"})
    void readsARate(String printed, String value) {
        assertThat(PrintedAmounts.rate(printed)).isEqualTo(Normalised.of(value));
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {"€|EUR", "EUR|EUR", "Euro|EUR", "US$|USD", "USD|USD", "£|GBP", "CHF|CHF"})
    void readsACurrency(String printed, String code) {
        assertThat(PrintedAmounts.currency(printed)).isEqualTo(Normalised.of(code));
    }

    // Dollars of the USA, Canada or Australia: the sign alone does not say.
    @ParameterizedTest
    @ValueSource(strings = {"$", "¥"})
    void doubtsASignSeveralCurrenciesUse(String printed) {
        assertThat(PrintedAmounts.currency(printed)).isEqualTo(Normalised.doubtful(null, Doubt.AMBIGUOUS_CURRENCY));
    }

    // Not the tail of a longer number.
    @ParameterizedTest
    @ValueSource(strings = {"100 %", "19.000 %", "ohne"})
    void doubtsWhatIsNoRate(String printed) {
        assertThat(PrintedAmounts.rate(printed)).isEqualTo(Normalised.doubtful(null, Doubt.NOT_A_RATE));
    }

    // Which days work, the document does not say: not counted as calendar days.
    @ParameterizedTest
    @ValueSource(strings = {"14 Werktage", "10 Arbeitstagen netto", "5 business days"})
    void doubtsWorkingDays(String printed) {
        assertThat(PrintedAmounts.days(printed).doubt()).isEqualTo(Doubt.WORKING_DAYS);
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {"30 Tagen|30", "14 Tage netto|14", "10 days|10", "30|30"})
    void readsDays(String printed, String days) {
        assertThat(PrintedAmounts.days(printed)).isEqualTo(Normalised.of(days));
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {
                "DE89 3704 0044 0532 0130 00|DE89370400440532013000",
                "NL20 INGB 0001 2345 67|NL20INGB0001234567",
                "at87 2011 1827 1580 4400|AT872011182715804400"
            })
    void readsAnIban(String printed, String compact) {
        assertThat(PrintedAmounts.iban(printed)).isEqualTo(Normalised.of(compact));
    }

    // One digit misread or mistyped, as on the sample with the wrong IBAN.
    @ParameterizedTest
    @ValueSource(strings = {"DE89 3704 0044 0532 0130 01", "DE98 3704 0044 0532 0130 00"})
    void doubtsAnIbanWhoseCheckDigitsDoNotFit(String printed) {
        assertThat(PrintedAmounts.iban(printed).doubt()).isEqualTo(Doubt.IBAN_CHECK_DIGITS);
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {"COBADEFFXXX|COBADEFFXXX", "INGBNL2A|INGBNL2A", "ingb nl2a|INGBNL2A"})
    void readsABic(String printed, String bic) {
        assertThat(PrintedAmounts.bic(printed)).isEqualTo(Normalised.of(bic));
    }

    @ParameterizedTest
    @ValueSource(strings = {"123", "Konto 4711", "COBA"})
    void doubtsWhatIsNoBankDetail(String printed) {
        assertThat(PrintedAmounts.iban(printed)).isEqualTo(Normalised.doubtful(null, Doubt.NOT_AN_IBAN));
        assertThat(PrintedAmounts.bic(printed)).isEqualTo(Normalised.doubtful(null, Doubt.NOT_A_BIC));
    }
}
