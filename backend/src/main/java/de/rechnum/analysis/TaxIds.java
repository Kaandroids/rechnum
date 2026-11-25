package de.rechnum.analysis;

import de.rechnum.analysis.Normalised.Doubt;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/** VAT identification numbers and German tax numbers in one notation each, whatever spacing they are printed with. */
final class TaxIds {

    private static final Pattern SEPARATORS = Pattern.compile("[ .\\-/]");
    private static final Pattern TAX_NUMBER = Pattern.compile("\\d{10,11}|\\d{13}");
    private static final Pattern VAT_ID = Pattern.compile("[A-Z]{2}[A-Z0-9+*]{2,12}");

    // What follows the country's letters, per member state of the EU (and Northern Ireland, XI), as the European
    // Commission's VIES lists the formats.
    private static final Map<String, Pattern> NATIONAL = Map.ofEntries(
            format("AT", "U\\d{8}"),
            format("BE", "[01]\\d{9}"),
            format("BG", "\\d{9,10}"),
            format("CY", "\\d{8}[A-Z]"),
            format("CZ", "\\d{8,10}"),
            format("DE", "\\d{9}"),
            format("DK", "\\d{8}"),
            format("EE", "\\d{9}"),
            format("EL", "\\d{9}"),
            format("ES", "[A-Z0-9]\\d{7}[A-Z0-9]"),
            format("FI", "\\d{8}"),
            format("FR", "[A-HJ-NP-Z0-9]{2}\\d{9}"),
            format("HR", "\\d{11}"),
            format("HU", "\\d{8}"),
            format("IE", "\\d{7}[A-Z]{1,2}|\\d[A-Z+*]\\d{5}[A-Z]"),
            format("IT", "\\d{11}"),
            format("LT", "\\d{9}|\\d{12}"),
            format("LU", "\\d{8}"),
            format("LV", "\\d{11}"),
            format("MT", "\\d{8}"),
            format("NL", "\\d{9}B\\d{2}"),
            format("PL", "\\d{10}"),
            format("PT", "\\d{9}"),
            format("RO", "\\d{2,10}"),
            format("SE", "\\d{12}"),
            format("SI", "\\d{8}"),
            format("SK", "\\d{10}"),
            format("XI", "\\d{9}|\\d{12}|GD\\d{3}|HA\\d{3}"));

    private TaxIds() {}

    /**
     * Whether a VAT id's prefix or a country's code names a member state of the EU, Northern Ireland's goods included:
     * the prefixes VIES knows, and GR, which VAT ids write EL.
     */
    static boolean inTheEu(String code) {
        return NATIONAL.containsKey(code) || code.equals("GR");
    }

    /** The country a VAT id's prefix names, as its ISO code: Greece's VAT ids say EL, its country code is GR. */
    static String country(String prefix) {
        return prefix.equals("EL") ? "GR" : prefix;
    }

    /** Without spaces and in capitals, such as {@code DE811111113}; doubtful if it is not built as one is. */
    static Normalised vatId(String printed) {
        var id = SEPARATORS.matcher(Printed.plain(printed)).replaceAll("").toUpperCase(Locale.ROOT);
        if (!VAT_ID.matcher(id).matches()) {
            return Normalised.doubtful(id, Doubt.NOT_A_VAT_ID);
        }
        // Greece's numbers start with EL; some print GR.
        if (id.startsWith("GR")) {
            id = "EL" + id.substring(2);
        }
        var national = NATIONAL.get(id.substring(0, 2));
        if (national == null) {
            return Normalised.doubtful(id, Doubt.VAT_ID_OF_UNKNOWN_COUNTRY);
        }
        if (!national.matcher(id.substring(2)).matches()) {
            return Normalised.doubtful(id, Doubt.NOT_A_VAT_ID);
        }
        if (id.startsWith("DE") && !germanCheckDigitFits(id.substring(2))) {
            return Normalised.doubtful(id, Doubt.VAT_ID_CHECK_DIGIT);
        }
        return Normalised.of(id);
    }

    /**
     * A German tax number as its digits only, such as {@code 3712345678}: the tax offices of the states print it with
     * different separators, and the federal notation has 13 digits. Only for a German sender: other countries build
     * their tax numbers in other ways.
     */
    static Normalised taxNumber(String printed) {
        var digits = SEPARATORS.matcher(Printed.plain(printed)).replaceAll("");
        return TAX_NUMBER.matcher(digits).matches()
                ? Normalised.of(digits)
                : Normalised.doubtful(digits, Doubt.NOT_A_TAX_NUMBER);
    }

    // The ninth digit of a German VAT identification number is a check digit (ISO 7064, MOD 11,10).
    private static boolean germanCheckDigitFits(String digits) {
        var product = 10;
        for (var position = 0; position < 8; position++) {
            var sum = (digits.charAt(position) - '0' + product) % 10;
            product = 2 * (sum == 0 ? 10 : sum) % 11;
        }
        return (11 - product) % 10 == digits.charAt(8) - '0';
    }

    private static Map.Entry<String, Pattern> format(String country, String pattern) {
        return Map.entry(country, Pattern.compile(pattern));
    }
}
