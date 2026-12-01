package de.rechnum.analysis;

import de.rechnum.analysis.Normalised.Doubt;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.HashSet;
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

    // The currency's sign or code, wherever it stands, also written against the digits; what is left is the number.
    private static final Pattern CURRENCY_PART =
            Pattern.compile("US\\$|[€$£¥]|(?<![A-Z])(?:EURO|EUR|USD|GBP|CHF|SFR|FR\\.)(?![A-Z])");
    // German, English and spaced thousands; a decimal part of up to three digits only so that 1.234 reads both ways.
    private static final Pattern GERMAN = german(3);
    private static final Pattern ENGLISH = english(3);
    private static final Pattern SPACED = Pattern.compile("\\d{1,3}(?: \\d{3})+(?:[.,]\\d{1,2})?");
    // Not the tail of a longer number: 100 % is no 0 %.
    private static final Pattern RATE = Pattern.compile("(?<![\\d.,])(\\d{1,2}(?:[.,]\\d{1,2})?) ?%");
    private static final Pattern BARE_RATE = Pattern.compile("\\d{1,2}(?:[.,]\\d{1,2})?");
    private static final Pattern A_RATE = Pattern.compile("\\d{1,2}(?:[.,]\\d{1,2})? ?%?");
    private static final Pattern DAYS =
            Pattern.compile("(\\d{1,3}) ?(?:Tagen|Tage|Tag|days|day)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern WORKING_DAYS = Pattern.compile(
            "(\\d{1,3}) ?(?:Werktagen|Werktage|Arbeitstagen|Arbeitstage|working days|business days)\\b",
            Pattern.CASE_INSENSITIVE);

    private PrintedAmounts() {}

    /**
     * An amount as an exact decimal with two places, such as {@code 1242.90} or {@code -76.16}. Doubtful when the
     * digits can be read two ways, as {@code 1.234} can, or when they are no amount at all.
     */
    static Normalised amount(String printed) {
        var read = read(printed, GERMAN, ENGLISH);
        if (read.values().isEmpty()) {
            return Normalised.doubtful(null, Doubt.NOT_AN_AMOUNT);
        }
        if (read.values().size() > 1) {
            return Normalised.doubtful(null, Doubt.AMBIGUOUS_AMOUNT);
        }
        var value = read.values().iterator().next();
        // Three decimals are no amount of money: a unit price per litre, or a misread.
        return value.scale() > 2
                ? Normalised.doubtful(null, Doubt.AMBIGUOUS_AMOUNT)
                : Normalised.of(
                        (read.negative() ? value.negate() : value).setScale(2).toPlainString());
    }

    /**
     * Every number the printed text can be, in German, English or spaced notation with the given patterns, the
     * currency's sign or code left out; and whether it is negative. Quantities and unit prices read it with more
     * decimals ({@link PrintedNumbers}).
     */
    static Readings read(String printed, Pattern german, Pattern english) {
        var text = CURRENCY_PART.matcher(Printed.plain(printed).toUpperCase()).replaceAll(" ");
        var signed = text.replace(" ", "");
        // A minus before or after, wherever the currency stood, or brackets around: -€76,16, 76,16 €-, (76,16).
        var negative = signed.startsWith("-") || signed.endsWith("-") || signed.startsWith("(") && signed.endsWith(")");
        var digits = text.replaceAll("[()+-]", " ").strip().replaceAll(" +", " ");
        var readings = new HashSet<BigDecimal>();
        if (german.matcher(digits).matches()) {
            readings.add(new BigDecimal(digits.replace(".", "").replace(',', '.')));
        }
        if (english.matcher(digits).matches()) {
            readings.add(new BigDecimal(digits.replace(",", "")));
        }
        if (SPACED.matcher(digits).matches()) {
            readings.add(new BigDecimal(digits.replace(" ", "").replace(',', '.')));
        }
        return new Readings(readings, negative);
    }

    // Thousands never start with a zero: 0.125 is no thousand-and-something in German, only a fraction in English.
    static Pattern german(int decimals) {
        return Pattern.compile("(?:[1-9]\\d{0,2}(?:\\.\\d{3})+|\\d+)(?:,\\d{1," + decimals + "})?");
    }

    static Pattern english(int decimals) {
        return Pattern.compile("(?:[1-9]\\d{0,2}(?:,\\d{3})+|\\d+)(?:\\.\\d{1," + decimals + "})?");
    }

    /** What a printed number can be read as: none, one, or several where the notation leaves it open. */
    record Readings(java.util.Set<BigDecimal> values, boolean negative) {}

    /**
     * Whether a text is a VAT rate as a whole, as a person gives one (#526): up to two digits, a decimal part of up to
     * two, and the percent sign or not, as {@link #rate} reads them. The dialog's check (rate-input.ts) follows it.
     */
    static boolean isRate(String text) {
        return A_RATE.matcher(Printed.plain(text)).matches();
    }

    /** A VAT rate in percent, such as {@code 19} or {@code 5.5}. */
    static Normalised rate(String printed) {
        var plain = Printed.plain(printed);
        var matcher = RATE.matcher(plain);
        // A VAT table may put the % in its heading and the bare figure in each row.
        var figure =
                matcher.find() ? matcher.group(1) : BARE_RATE.matcher(plain).matches() ? plain : null;
        if (figure == null) {
            return Normalised.doubtful(null, Doubt.NOT_A_RATE);
        }
        return Normalised.of(
                new BigDecimal(figure.replace(',', '.')).stripTrailingZeros().toPlainString());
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
        var working = WORKING_DAYS.matcher(Printed.plain(printed));
        if (working.find()) {
            // Not counted as calendar days: which days work, the document does not say.
            return Normalised.doubtful(working.group(1), Doubt.WORKING_DAYS);
        }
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
