package de.rechnum.analysis;

import de.rechnum.analysis.Normalised.Doubt;
import java.util.regex.Pattern;

/**
 * Quantities and unit prices as printed on a position (ADR 0052): with more decimals than an amount of money, such as
 * {@code 2,5} hours or {@code 0,0125 €} a piece. Read as {@link PrintedAmounts} reads amounts: a notation that reads
 * two ways is doubtful, never guessed.
 */
final class PrintedNumbers {

    private static final Pattern GERMAN = PrintedAmounts.german(4);
    private static final Pattern ENGLISH = PrintedAmounts.english(4);

    private PrintedNumbers() {}

    /** A quantity, such as {@code 2.5}; its unit is read apart. */
    static Normalised quantity(String printed) {
        return number(printed);
    }

    /** A unit price, such as {@code 0.0125} or {@code -5}; the currency is the invoice's. */
    static Normalised unitPrice(String printed) {
        return number(printed);
    }

    private static Normalised number(String printed) {
        var read = PrintedAmounts.read(printed, GERMAN, ENGLISH);
        if (read.values().isEmpty()) {
            return Normalised.doubtful(null, Doubt.NOT_A_NUMBER);
        }
        if (read.values().size() > 1) {
            return Normalised.doubtful(null, Doubt.AMBIGUOUS_NUMBER);
        }
        var value = read.values().iterator().next().stripTrailingZeros();
        return Normalised.of((read.negative() ? value.negate() : value).toPlainString());
    }
}
