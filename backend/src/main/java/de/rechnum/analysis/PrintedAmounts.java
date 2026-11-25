package de.rechnum.analysis;

import de.rechnum.analysis.Normalised.Doubt;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;

/**
 * Reads amounts, rates, currencies and days as invoices print them (ADR 0050): German and English notations, a currency
 * sign or code before or after, a minus before or after. A form that can be read two ways is doubtful, never guessed.
 */
final class PrintedAmounts {

    // Signs and codes a total is printed with; a sign several currencies share is no currency by itself.
    private static final Map<String, String> CURRENCIES = Map.ofEntries(
            Map.entry("€", "EUR"),
            Map.entry("EUR", "EUR"),
            Map.entry("EURO", "EUR"),
            Map.entry("US$", "USD"),
            Map.entry("USD", "USD"),
            Map.entry("£", "GBP"),
            Map.entry("GBP", "GBP"),
            Map.entry("CHF", "CHF"),
            Map.entry("SFR", "CHF"),
            Map.entry("FR.", "CHF"));
    private static final Pattern ISO_CODE = Pattern.compile("[A-Z]{3}");
    private static final Pattern SHARED_SIGNS = Pattern.compile("[$¥]|KR|KR\\.");

    // The currency's sign or code, wherever it stands; what is left is the number.
    private static final Pattern CURRENCY_PART = Pattern.compile("US\\$|[€$£¥]|\\b(?:EUR|USD|GBP|CHF|SFR|EURO)\\b");
    private static final Pattern NUMBER = Pattern.compile("\\d{1,3}(?:[., ]\\d{3})*(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)?");
    private static final Pattern RATE = Pattern.compile("(\\d{1,2}(?:[.,]\\d{1,2})?) ?%");
    private static final Pattern DAYS =
            Pattern.compile("(\\d{1,3}) ?(?:Tagen|Tage|Tag|days|day|Werktagen|Werktage)\\b", Pattern.CASE_INSENSITIVE);

    private PrintedAmounts() {}

    /**
     * An amount as an exact decimal with two places, such as {@code 1242.90} or {@code -76.16}. Doubtful when the
     * digits can be read two ways, as {@code 1.234} can, or when they are no amount at all.
     */
    static Normalised amount(String printed) {
        var text = Printed.plain(printed).toUpperCase();
        var negative =
                text.matches(".*(?:^|[^\\d])-\\s*\\d.*") || text.matches(".*\\d\\s*-$") || text.matches("^\\(.*\\)$");
        var digits = CURRENCY_PART
                .matcher(text)
                .replaceAll(" ")
                .replaceAll("[()+-]", " ")
                .strip();
        if (!NUMBER.matcher(digits).matches()) {
            return Normalised.doubtful(null, Doubt.NOT_AN_AMOUNT);
        }
        return decimal(digits)
                .map(value -> Normalised.of(
                        (negative ? value.negate() : value).setScale(2).toPlainString()))
                .orElseGet(() -> Normalised.doubtful(null, Doubt.AMBIGUOUS_AMOUNT));
    }

    // The last separator followed by one or two digits is the decimal one; one followed by three digits, alone, may be
    // either: 1.234 is a thousand in German and one and a bit in English.
    private static Optional<BigDecimal> decimal(String digits) {
        var plain = digits.replace(" ", "");
        var last = Math.max(plain.lastIndexOf('.'), plain.lastIndexOf(','));
        if (last < 0) {
            return Optional.of(new BigDecimal(plain));
        }
        var after = plain.length() - last - 1;
        var separator = plain.charAt(last);
        var sameSeparatorBefore = plain.indexOf(separator) < last;
        var otherSeparator = separator == '.' ? ',' : '.';
        if (after == 3 && !sameSeparatorBefore && plain.indexOf(otherSeparator) < 0) {
            return Optional.empty();
        }
        if (after == 3 || sameSeparatorBefore) {
            // Only thousands: 1.234.567 or 1,234 after another group.
            return Optional.of(new BigDecimal(plain.replace(".", "").replace(",", "")));
        }
        if (after > 2) {
            return Optional.empty();
        }
        var whole = plain.substring(0, last).replace(".", "").replace(",", "");
        return Optional.of(new BigDecimal(whole + "." + plain.substring(last + 1)));
    }

    /** A VAT rate in percent, such as {@code 19} or {@code 5.5}. */
    static Normalised rate(String printed) {
        var matcher = RATE.matcher(Printed.plain(printed));
        if (!matcher.find()) {
            return Normalised.doubtful(null, Doubt.NOT_A_RATE);
        }
        return Normalised.of(new BigDecimal(matcher.group(1).replace(',', '.'))
                .stripTrailingZeros()
                .toPlainString());
    }

    /** A currency as its ISO code; a sign several currencies use, such as {@code $} alone, is doubtful. */
    static Normalised currency(String printed) {
        var text = Printed.plain(printed).toUpperCase();
        var known = CURRENCIES.get(text);
        if (known != null) {
            return Normalised.of(known);
        }
        if (SHARED_SIGNS.matcher(text).matches()) {
            return Normalised.doubtful(null, Doubt.AMBIGUOUS_CURRENCY);
        }
        return ISO_CODE.matcher(text).matches()
                ? Normalised.of(text)
                : Normalised.doubtful(null, Doubt.UNKNOWN_CURRENCY);
    }

    /** The currency an amount is printed with, such as {@code €} in {@code € 410.00}; none if it shows none. */
    static Optional<String> currencyOf(String printedAmount) {
        var matcher = CURRENCY_PART.matcher(Printed.plain(printedAmount).toUpperCase());
        return matcher.find() ? Optional.of(matcher.group()) : Optional.empty();
    }

    /** A number of days, such as {@code 30} for {@code 30 Tagen}. */
    static Normalised days(String printed) {
        var matcher = DAYS.matcher(Printed.plain(printed));
        if (matcher.find()) {
            return Normalised.of(matcher.group(1));
        }
        var digits = Printed.plain(printed);
        return digits.matches("\\d{1,3}") ? Normalised.of(digits) : Normalised.doubtful(null, Doubt.NOT_DAYS);
    }

    /** An IBAN without spaces, in capitals; doubtful when it is not built as one or its check digits do not fit. */
    static Normalised iban(String printed) {
        var compact = Printed.plain(printed).replace(" ", "").toUpperCase();
        if (!compact.matches("[A-Z]{2}\\d{2}[A-Z0-9]{11,30}")) {
            return Normalised.doubtful(null, Doubt.NOT_AN_IBAN);
        }
        var rearranged = compact.substring(4) + compact.substring(0, 4);
        var number = new StringBuilder();
        for (var character : rearranged.toCharArray()) {
            number.append(Character.digit(character, 36));
        }
        // ISO 13616: the number with the country and check digits moved to its end leaves one when divided by 97.
        return new BigInteger(number.toString()).mod(BigInteger.valueOf(97)).intValue() == 1
                ? Normalised.of(compact)
                : Normalised.doubtful(compact, Doubt.IBAN_CHECK_DIGITS);
    }

    /** A BIC of eight or eleven characters, in capitals. */
    static Normalised bic(String printed) {
        var compact = Printed.plain(printed).replace(" ", "").toUpperCase();
        return compact.matches("[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?")
                ? Normalised.of(compact)
                : Normalised.doubtful(null, Doubt.NOT_A_BIC);
    }
}
