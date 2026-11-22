package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.analysis.Normalised.Doubt;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class PrintedAddressesTest {

    // One sender's address, printed in different ways on its documents, reads as the same.
    @ParameterizedTest
    @ValueSource(
            strings = {
                "Geibelstraße 12",
                "Geibelstr. 12",
                "Geibelstr 12",
                "Geibelstrasse 12",
                "GEIBELSTRASSE 12",
                "  Geibelstr.   12 ",
                "Geibelstraße 12,",
                "Geibelstr.12",
                "Geibelstraße\u00A012"
            })
    void aStreetReadsTheSameHoweverItIsAbbreviated(String printed) {
        assertThat(PrintedAddresses.street(printed)).isEqualTo(Normalised.of("geibelstraße 12"));
    }

    @ParameterizedTest
    @CsvSource({
        "Hanauer Landstr. 300, hanauer landstraße 300",
        "Straße des 17. Juni 135, straße des 17. juni 135",
        "Sonnenallee 210 a, sonnenallee 210a",
        "Sonnenallee 210A, sonnenallee 210a",
        "Am Markt 1-3, am markt 1-3",
        "Am Markt 1 - 3, am markt 1-3",
        "Am Markt 1 - 3 - 5, am markt 1-3-5",
        "Am Markt 1 - 3a, am markt 1-3a",
        // A number and what follows a dash, which is no range of house numbers.
        "Weg 12 - 3. OG, weg 12 - 3. og",
        "Hauptstr.12a, hauptstraße 12a",
        "Str. der Einheit 4, straße der einheit 4",
        // No street: nothing in it is taken for one.
        "Postfach 10 20 30, postfach 10 20 30",
        "Strandweg 5, strandweg 5"
    })
    void aStreetIsWrittenOutInSmallLetters(String printed, String value) {
        assertThat(PrintedAddresses.street(printed)).isEqualTo(Normalised.of(value));
    }

    @ParameterizedTest
    @CsvSource({
        "10115, 10115",
        "D-10115, 10115",
        "D - 10115, 10115",
        "DE-10115, 10115",
        "D 10115, 10115",
        "A-1010, 1010",
        "CH-8001, 8001",
        "F-75001, 75001",
        "H-1051, 1051",
        "N-0150, 0150",
        "P-1000, 1000",
        "FIN-00100, 00100",
        "GR-10431, 10431",
        "SK-811 01, 811 01",
        // Letters that are part of the postcode stay.
        "1234 AB, 1234 AB",
        "AB-1234, AB-1234",
        "SW1A 1AA, SW1A 1AA"
    })
    void aPostcodeLosesTheCountryBeforeIt(String printed, String value) {
        assertThat(PrintedAddresses.postcode(printed)).isEqualTo(Normalised.of(value));
    }

    @ParameterizedTest
    @CsvSource({
        "Deutschland, DE",
        "DEUTSCHLAND, DE",
        "Germany, DE",
        "DE, DE",
        "DEU, DE",
        "D, DE",
        "Bundesrepublik Deutschland, DE",
        "Österreich, AT",
        "Austria, AT",
        "Schweiz, CH",
        "Niederlande, NL",
        "Holland, NL",
        "Frankreich, FR",
        "Vereinigtes Königreich, GB",
        "UK, GB",
        "USA, US",
        "Türkei, TR",
        // Names in everyday use that the Java runtime's data has moved away from, or never had.
        "Turkey, TR",
        "Czech Republic, CZ",
        "Tschechische Republik, CZ",
        "Tschechien, CZ",
        "The Netherlands, NL",
        "United States of America, US",
        "Grossbritannien, GB",
        "Großbritannien, GB",
        "Hong Kong, HK",
        "Kosovo, XK",
        // The letters cars carry.
        "F, FR",
        "I, IT",
        "FL, LI",
        // In the country's own language, as a sender abroad prints it.
        "Italia, IT",
        "España, ES",
        "Polska, PL",
        "Nederland, NL",
        "Türkiye, TR",
        "Belgique, BE",
        "België, BE",
        "Suisse, CH",
        "Svizzera, CH",
        "Česko, CZ",
        "Danmark, DK",
        "Sverige, SE",
        "Ελλάδα, GR",
        // Far from Europe too: every country of ISO 3166 is known.
        "Japan, JP",
        "Brasilien, BR",
        "Südafrika, ZA",
        "New Zealand, NZ"
    })
    void aCountryIsItsCode(String printed, String code) {
        assertThat(PrintedAddresses.country(printed)).isEqualTo(Normalised.of(code));
    }

    @ParameterizedTest
    @ValueSource(strings = {"Berlin", "Bayern", "EU", "Musterland"})
    void whatIsNoCountryIsInDoubt(String printed) {
        assertThat(PrintedAddresses.country(printed)).isEqualTo(Normalised.doubtful(null, Doubt.UNKNOWN_COUNTRY));
    }

    @ParameterizedTest
    @CsvSource({"Kaiser  Bürobedarf   GmbH, Kaiser Bürobedarf GmbH", "' RE-2026-11-4711 ', RE-2026-11-4711"})
    void aTextKeepsItsLettersAndLosesSpareSpaces(String printed, String value) {
        assertThat(PrintedAddresses.text(printed)).isEqualTo(Normalised.of(value));
    }
}
