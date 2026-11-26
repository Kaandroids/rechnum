package de.rechnum.analysis;

import de.rechnum.analysis.Normalised.Doubt;
import java.math.BigDecimal;
import java.util.HashSet;
import java.util.regex.Pattern;

/**
 * Quantities and unit prices as printed on a position (ADR 0052): with more decimals than an amount of money, such as
 * {@code 2,5} hours or {@code 0,0125 €} a piece. As {@link PrintedAmounts}, a notation that reads two ways is doubtful,
 * never guessed.
 */
final class PrintedNumbers {

    private static final Pattern CURRENCY_PART =
            Pattern.compile("US\\$|[€$£¥]|(?<![A-Z])(?:EURO|EUR|USD|GBP|CHF|SFR|FR\\.)(?![A-Z])");
    // German and English thousands, up to four decimals: 1.000 reads both ways, 1.000,5 and 1,000.5 only one.
    private static final Pattern GERMAN = Pattern.compile("\\d{1,3}(?:\\.\\d{3})*(?:,\\d{1,4})?|\\d+(?:,\\d{1,4})?");
    private static final Pattern ENGLISH = Pattern.compile("\\d{1,3}(?:,\\d{3})*(?:\\.\\d{1,4})?|\\d+(?:\\.\\d{1,4})?");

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
        var text = CURRENCY_PART.matcher(Printed.plain(printed).toUpperCase()).replaceAll(" ");
        var signed = text.replace(" ", "");
        var negative = signed.startsWith("-") || signed.endsWith("-");
        var digits = text.replaceAll("[+-]", " ").strip().replaceAll(" +", "");
        var readings = new HashSet<BigDecimal>();
        if (GERMAN.matcher(digits).matches()) {
            readings.add(new BigDecimal(digits.replace(".", "").replace(',', '.')));
        }
        if (ENGLISH.matcher(digits).matches()) {
            readings.add(new BigDecimal(digits.replace(",", "")));
        }
        if (readings.isEmpty()) {
            return Normalised.doubtful(null, Doubt.NOT_A_NUMBER);
        }
        if (readings.size() > 1) {
            return Normalised.doubtful(null, Doubt.AMBIGUOUS_NUMBER);
        }
        var value = readings.iterator().next().stripTrailingZeros();
        return Normalised.of((negative ? value.negate() : value).toPlainString());
    }
}
