package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.analysis.Normalised.Doubt;
import org.junit.jupiter.api.Test;

class PrintedNumbersTest {

    @Test
    void readsQuantitiesAndUnitPricesWithMoreDecimalsThanMoney() {
        assertThat(PrintedNumbers.quantity("2,5")).isEqualTo(Normalised.of("2.5"));
        assertThat(PrintedNumbers.quantity("10")).isEqualTo(Normalised.of("10"));
        assertThat(PrintedNumbers.unitPrice("0,0125 €")).isEqualTo(Normalised.of("0.0125"));
        assertThat(PrintedNumbers.unitPrice("1.234,50 €")).isEqualTo(Normalised.of("1234.5"));
        assertThat(PrintedNumbers.unitPrice("$ 1,152.00")).isEqualTo(Normalised.of("1152"));
        assertThat(PrintedNumbers.unitPrice("-5,00 €")).isEqualTo(Normalised.of("-5"));
        // Read as amounts are: brackets for a negative one, and thousands never starting with a zero.
        assertThat(PrintedNumbers.unitPrice("(5,00 €)")).isEqualTo(Normalised.of("-5"));
        assertThat(PrintedNumbers.unitPrice("0.125")).isEqualTo(Normalised.of("0.125"));
    }

    // 1.000 is a thousand in German and one in English: never guessed.
    @Test
    void aNumberThatReadsTwoWaysOrNotAtAllIsDoubtful() {
        assertThat(PrintedNumbers.quantity("1.000").doubt()).isEqualTo(Doubt.AMBIGUOUS_NUMBER);
        assertThat(PrintedNumbers.quantity("pauschal").doubt()).isEqualTo(Doubt.NOT_A_NUMBER);
    }
}
