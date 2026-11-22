package de.rechnum.analysis;

import de.rechnum.analysis.Normalised.Doubt;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Names, streets, postcodes and countries in the notation rechnum compares them in. Two documents of one sender print
 * its address in different ways ("Geibelstr. 12", "Geibelstrasse 12", "Geibelstraße 12"); these read as the same. What
 * is shown to a person is always the printed text, never this.
 */
final class PrintedAddresses {

    private static final Pattern SPACES = Pattern.compile("\\s+");
    private static final Pattern STREET_SHORT = Pattern.compile("str\\.|str(?=\\s|$)|strasse");
    private static final Pattern NUMBER_LETTER = Pattern.compile("(\\d)\\s+([a-z])(?=\\s|$)");
    private static final Pattern COUNTRY_BEFORE_POSTCODE = Pattern.compile("^[A-Za-z]{1,3}\\s*-\\s*");

    // Every country of ISO 3166 (about 250) by its code, by its name in German and in English and by its name in its
    // own languages, and the names documents use besides.
    private static final Map<String, String> COUNTRIES = countries();

    private PrintedAddresses() {}

    /** A text with single spaces and none around it: a name, a city, a number as printed. */
    static Normalised text(String printed) {
        return Normalised.of(SPACES.matcher(printed.strip()).replaceAll(" "));
    }

    /** A street in small letters with "straße" written out and the house number closed up. */
    static Normalised street(String printed) {
        var street = SPACES.matcher(printed.strip()).replaceAll(" ").toLowerCase(Locale.GERMAN);
        street = STREET_SHORT.matcher(street).replaceAll("straße");
        street = NUMBER_LETTER.matcher(street).replaceAll("$1$2");
        return Normalised.of(street.replaceAll("[.,]+$", ""));
    }

    /** A postcode without the country's letter before it, such as {@code 10115} for {@code D-10115}. */
    static Normalised postcode(String printed) {
        return Normalised.of(
                SPACES.matcher(COUNTRY_BEFORE_POSTCODE.matcher(printed.strip()).replaceFirst(""))
                        .replaceAll(" "));
    }

    /** A country as its two-letter code (ISO 3166), such as {@code DE} for {@code Deutschland}. */
    static Normalised country(String printed) {
        var code = COUNTRIES.get(SPACES.matcher(printed.strip()).replaceAll(" ").toLowerCase(Locale.ROOT));
        return code == null ? Normalised.doubtful(null, Doubt.UNKNOWN_COUNTRY) : Normalised.of(code);
    }

    private static Map<String, String> countries() {
        var countries = new HashMap<String, String>();
        for (var code : Locale.getISOCountries()) {
            var country = Locale.of("", code);
            countries.put(code.toLowerCase(Locale.ROOT), code);
            countries.put(country.getISO3Country().toLowerCase(Locale.ROOT), code);
            countries.put(country.getDisplayCountry(Locale.GERMAN).toLowerCase(Locale.ROOT), code);
            countries.put(country.getDisplayCountry(Locale.ENGLISH).toLowerCase(Locale.ROOT), code);
        }
        // A sender abroad prints its country in its own language: "Italia", "España", "Polska", "Nederland".
        for (var language : Locale.getAvailableLocales()) {
            if (!language.getCountry().isEmpty() && countries.containsValue(language.getCountry())) {
                countries.putIfAbsent(
                        language.getDisplayCountry(language).toLowerCase(Locale.ROOT), language.getCountry());
            }
        }
        // What addresses print besides: the letters before a postcode, and everyday names.
        countries.putAll(Map.of(
                "d", "DE",
                "brd", "DE",
                "bundesrepublik deutschland", "DE",
                "a", "AT",
                "uk", "GB",
                "england", "GB",
                "great britain", "GB",
                "großbritannien", "GB",
                "usa", "US",
                "holland", "NL"));
        return countries;
    }
}
