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

    private static final Pattern STREET_SHORT = Pattern.compile("strasse|str\\.|str(?= |$|\\d)");
    private static final Pattern STREET_BEFORE_NUMBER = Pattern.compile("straße(?=\\d)");
    private static final Pattern NUMBER_LETTER = Pattern.compile("(\\d) ([a-z])(?= |$)");
    // A range of house numbers, "1 - 3" or "1 - 3 - 5", not a number and whatever follows a dash ("12 - 3. OG").
    private static final Pattern NUMBER_TO_NUMBER = Pattern.compile("(\\d) ?- ?(?=\\d+[a-z]?(?: |$))");
    private static final Pattern TRAILING_MARKS = Pattern.compile("[.,]+$");

    // Letters before a postcode, as "D-10115" or "A 1010". They are taken off only if they name a country, since
    // letters may belong to the postcode itself.
    private static final Pattern LETTERS_BEFORE_POSTCODE = Pattern.compile("^([A-Za-z]{1,3}) ?[- ] ?(?=\\d)");

    // Every country of ISO 3166 (about 250) by its code, by its name in German and in English and by its name in its
    // own languages, and the names documents use besides. The names come from the Java runtime's language data, which
    // changes a name now and then ("Turkey" became "Türkiye"); the names in everyday use are listed here, and a test
    // holds the common ones, so a change of the runtime shows as a failing test and not as another output.
    private static final Map<String, String> COUNTRIES = countries();

    private PrintedAddresses() {}

    /** A text with single spaces and none around it: a name, a city, a number as printed. */
    static Normalised text(String printed) {
        return Normalised.of(Printed.plain(printed));
    }

    /** A street in small letters with "straße" written out and the house number closed up. */
    static Normalised street(String printed) {
        var street = Printed.plain(printed).toLowerCase(Locale.GERMAN);
        street = STREET_SHORT.matcher(street).replaceAll("straße");
        street = STREET_BEFORE_NUMBER.matcher(street).replaceAll("straße ");
        street = NUMBER_LETTER.matcher(street).replaceAll("$1$2");
        street = NUMBER_TO_NUMBER.matcher(street).replaceAll("$1-");
        return Normalised.of(TRAILING_MARKS.matcher(street).replaceFirst(""));
    }

    /** A postcode without the country's letters before it, such as {@code 10115} for {@code D-10115}. */
    static Normalised postcode(String printed) {
        var postcode = Printed.plain(printed);
        var letters = LETTERS_BEFORE_POSTCODE.matcher(postcode);
        return Normalised.of(
                letters.find() && COUNTRIES.containsKey(key(letters.group(1)))
                        ? postcode.substring(letters.end())
                        : postcode);
    }

    /** A country as its two-letter code (ISO 3166), such as {@code DE} for {@code Deutschland}. */
    static Normalised country(String printed) {
        var code = COUNTRIES.get(key(Printed.plain(printed)));
        return code == null ? Normalised.doubtful(null, Doubt.UNKNOWN_COUNTRY) : Normalised.of(code);
    }

    // In small letters, without "the" before it, and with "ss" for "ß", which Swiss documents never print.
    private static String key(String name) {
        var key = name.toLowerCase(Locale.ROOT).replace("ß", "ss");
        return key.startsWith("the ") ? key.substring(4) : key;
    }

    private static Map<String, String> countries() {
        var countries = new HashMap<String, String>();
        for (var code : Locale.getISOCountries()) {
            var country = Locale.of("", code);
            countries.put(key(code), code);
            countries.put(key(country.getISO3Country()), code);
            countries.put(key(country.getDisplayCountry(Locale.GERMAN)), code);
            countries.put(key(country.getDisplayCountry(Locale.ENGLISH)), code);
        }
        // A sender abroad prints its country in its own language: "Italia", "España", "Polska", "Nederland".
        for (var language : Locale.getAvailableLocales()) {
            if (!language.getCountry().isEmpty() && countries.containsValue(language.getCountry())) {
                countries.putIfAbsent(key(language.getDisplayCountry(language)), language.getCountry());
            }
        }
        // What addresses print besides: the letters before a postcode, everyday names, and names the runtime's data
        // has moved away from.
        countries.putAll(Map.ofEntries(
                Map.entry("d", "DE"),
                Map.entry("brd", "DE"),
                Map.entry("bundesrepublik deutschland", "DE"),
                Map.entry("a", "AT"),
                // The letters cars carry, which addresses put before a postcode.
                Map.entry("f", "FR"),
                Map.entry("i", "IT"),
                Map.entry("b", "BE"),
                Map.entry("l", "LU"),
                Map.entry("e", "ES"),
                Map.entry("s", "SE"),
                Map.entry("h", "HU"),
                Map.entry("n", "NO"),
                Map.entry("p", "PT"),
                Map.entry("fl", "LI"),
                Map.entry("republik österreich", "AT"),
                Map.entry("uk", "GB"),
                Map.entry("england", "GB"),
                Map.entry("great britain", "GB"),
                Map.entry("grossbritannien", "GB"),
                Map.entry("usa", "US"),
                Map.entry("united states of america", "US"),
                Map.entry("vereinigte staaten von amerika", "US"),
                Map.entry("holland", "NL"),
                Map.entry("turkey", "TR"),
                Map.entry("türkei", "TR"),
                Map.entry("czech republic", "CZ"),
                Map.entry("tschechische republik", "CZ"),
                Map.entry("tschechien", "CZ"),
                Map.entry("hong kong", "HK"),
                Map.entry("hongkong", "HK"),
                Map.entry("kosovo", "XK"),
                Map.entry("russland", "RU"),
                Map.entry("südkorea", "KR"),
                Map.entry("south korea", "KR")));
        return countries;
    }
}
