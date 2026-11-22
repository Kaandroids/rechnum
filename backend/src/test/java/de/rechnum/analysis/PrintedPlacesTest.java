package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import de.rechnum.analysis.PrintedPlaces.Box;
import de.rechnum.analysis.TestPdfs.Placed;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;

/** Texts placed on an A4 page (595 by 842 points), and where they are found. */
class PrintedPlacesTest {

    private static final double WIDTH = 595;
    private static final double HEIGHT = 842;

    @Test
    void findsATextWhereItIsPrinted() {
        var page = page(0, new Placed("Rechnungsnummer", 60, 200), new Placed("RE-2026-11-4711", 300, 200));

        var box = PrintedPlaces.find(page, "RE-2026-11-4711", "Rechnungsnummer").orElseThrow();

        // Its first letter stands 300 points from the left, on a baseline 200 points from the top.
        assertThat(box.x()).isCloseTo(300 / WIDTH, within(0.005));
        assertThat(box.y() + box.height()).isCloseTo(200 / HEIGHT, within(0.005));
        assertThat(box.height()).isBetween(0.004, 0.02);
        assertThat(box.width()).isBetween(0.08, 0.2);
    }

    // A file's text and what the model read differ in spaces; nothing else may differ.
    @Test
    void spacesDoNotCountAndEverythingElseDoes() {
        var page = page(0, new Placed("DE 811 111 113", 60, 200), new Placed("Kaiser Bürobedarf GmbH", 60, 240));

        assertThat(PrintedPlaces.find(page, "DE811111113", null)).isPresent();
        assertThat(PrintedPlaces.find(page, "DE 811111113", null)).isPresent();
        assertThat(PrintedPlaces.find(page, "KaiserBürobedarf GmbH", null)).isPresent();
        assertThat(PrintedPlaces.find(page, "DE811111114", null)).isEmpty();
        assertThat(PrintedPlaces.find(page, "Kaiser Burobedarf GmbH", null)).isEmpty();
        assertThat(PrintedPlaces.find(page, "kaiser bürobedarf gmbh", null)).isEmpty();
        assertThat(PrintedPlaces.find(page, "  ", null)).isEmpty();
    }

    @Test
    void ofSeveralPlacesTheOneNearestToItsLabelWins() {
        var page = page(
                0,
                new Placed("Rechnungsdatum", 60, 200),
                new Placed("16.11.2026", 300, 200),
                new Placed("Lieferdatum", 60, 600),
                new Placed("16.11.2026", 300, 600));

        var invoice = PrintedPlaces.find(page, "16.11.2026", "Rechnungsdatum").orElseThrow();
        var delivery = PrintedPlaces.find(page, "16.11.2026", "Lieferdatum").orElseThrow();
        var first = PrintedPlaces.find(page, "16.11.2026", null).orElseThrow();
        var unknownLabel = PrintedPlaces.find(page, "16.11.2026", "Fälligkeit").orElseThrow();

        assertThat(bottom(invoice)).isCloseTo(200 / HEIGHT, within(0.005));
        assertThat(bottom(delivery)).isCloseTo(600 / HEIGHT, within(0.005));
        // Without a label, or with one that is not on the page, the first place is taken.
        assertThat(first).isEqualTo(invoice);
        assertThat(unknownLabel).isEqualTo(invoice);
    }

    // An invoice names its number at the top, beside its label, and again in the sentence about the payment. The
    // sentence has the label right before the number, nearer than the form has: the form's place is still the one.
    @Test
    void theFirstPlaceWithItsLabelBeforeOrAboveItWins() {
        var page = page(
                0,
                new Placed("Rechnungsnummer", 340, 140),
                new Placed("RE-2026-11-4711", 470, 140),
                new Placed("Bitte geben Sie die Rechnungsnummer RE-2026-11-4711 an.", 60, 470),
                new Placed("Kundennummer", 60, 300),
                new Placed("K-10442", 60, 314));

        var number =
                PrintedPlaces.find(page, "RE-2026-11-4711", "Rechnungsnummer").orElseThrow();
        var customer = PrintedPlaces.find(page, "K-10442", "Kundennummer").orElseThrow();

        assertThat(bottom(number)).isCloseTo(140 / HEIGHT, within(0.005));
        // A label above its value, as a column prints it.
        assertThat(bottom(customer)).isCloseTo(314 / HEIGHT, within(0.005));
    }

    // The label stands after the value, or far from it: no place has it before or above, and the nearest wins.
    @Test
    void withoutALabelBeforeOrAboveThePlaceNearestToALabelWins() {
        var page = page(
                0,
                new Placed("16.11.2026", 60, 100),
                new Placed("16.11.2026", 60, 600),
                new Placed("Lieferdatum", 300, 600));

        assertThat(bottom(PrintedPlaces.find(page, "16.11.2026", "Lieferdatum").orElseThrow()))
                .isCloseTo(600 / HEIGHT, within(0.005));
    }

    // "1142" is the invoice's number, not the end of a VAT id further up the page.
    @Test
    void aPlaceOfWholeWordsWinsOverOneInsideALongerNumber() {
        var page = page(0, new Placed("DE844421142", 60, 100), new Placed("Rechnung 1142", 60, 300));

        var box = PrintedPlaces.find(page, "1142", null).orElseThrow();

        assertThat(bottom(box)).isCloseTo(300 / HEIGHT, within(0.005));
        // Inside a longer number is still a place, if it is the only one.
        assertThat(PrintedPlaces.find(page, "8444", null)).isPresent();
    }

    @Test
    void aTextOverSeveralWordsIsOneBox() {
        var page = page(0, new Placed("Kaiser Bürobedarf GmbH", 60, 200));

        var name = PrintedPlaces.find(page, "Kaiser Bürobedarf GmbH", null).orElseThrow();
        var word = PrintedPlaces.find(page, "Kaiser", null).orElseThrow();

        assertThat(name.x()).isEqualTo(word.x());
        assertThat(name.width()).isGreaterThan(word.width() * 3);
    }

    // A page shown turned, as a scanner turns a landscape sheet: the box is where the text is seen, so a highlight
    // drawn over the shown page covers it.
    @Test
    void onATurnedPageTheBoxIsWhereTheTextIsShown() {
        var placed = new Placed("Rechnung", 100, 200);

        var upright = PrintedPlaces.find(page(0, placed), "Rechnung", null).orElseThrow();
        var quarter = PrintedPlaces.find(page(90, placed), "Rechnung", null).orElseThrow();
        var half = PrintedPlaces.find(page(180, placed), "Rechnung", null).orElseThrow();
        var threeQuarters =
                PrintedPlaces.find(page(270, placed), "Rechnung", null).orElseThrow();

        // Upright: 100 from the left, 200 from the top of a page 595 wide.
        assertThat(upright.x()).isCloseTo(100 / WIDTH, within(0.005));
        assertThat(upright.width()).isGreaterThan(upright.height() * 2);
        // A quarter turn: the page is shown 842 wide; the text runs down, near the right edge.
        assertThat(quarter.x()).isCloseTo((HEIGHT - 200) / HEIGHT, within(0.01));
        assertThat(quarter.y()).isCloseTo(100 / WIDTH, within(0.005));
        assertThat(quarter.height()).isGreaterThan(quarter.width() * 2);
        // Half a turn: upside down, from the opposite corner.
        assertThat(half.x() + half.width()).isCloseTo((WIDTH - 100) / WIDTH, within(0.005));
        assertThat(half.y()).isCloseTo((HEIGHT - 200) / HEIGHT, within(0.005));
        // Three quarters: the text runs up, near the left edge.
        assertThat(threeQuarters.x() + threeQuarters.width()).isCloseTo(200 / HEIGHT, within(0.01));
        assertThat(threeQuarters.y() + threeQuarters.height()).isCloseTo((WIDTH - 100) / WIDTH, within(0.005));
        for (var box : List.of(upright, quarter, half, threeQuarters)) {
            assertThat(box.x()).isBetween(0.0, 1.0);
            assertThat(box.y()).isBetween(0.0, 1.0);
            assertThat(box.x() + box.width()).isBetween(0.0, 1.0);
            assertThat(box.y() + box.height()).isBetween(0.0, 1.0);
        }
    }

    @Test
    void aPageThatIsAPictureHasNoCharacters() {
        var pages = PageText.of(TestPdfs.withPages(List.of("", "Seite 2")), Duration.ofSeconds(30));

        assertThat(pages).hasSize(2);
        assertThat(pages.get(0).characters()).isEmpty();
        assertThat(pages.get(1).characters()).isNotEmpty();
    }

    // The inspection stops at a page's first character; reading all of them is bounded here.
    @Test
    void readingCharactersWithoutEndIsGivenUp() {
        var file = TestPdfs.withPages(List.of("x".repeat((int) FileInspection.MAX_INSTRUCTIONS + 1)));

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> PageText.of(file, Duration.ofSeconds(60)))
                .isInstanceOfSatisfying(
                        CannotBeAnalysed.class,
                        refusal -> assertThat(refusal.reason()).isEqualTo(CannotBeAnalysed.Reason.TOO_LARGE));
    }

    private static double bottom(Box box) {
        return box.y() + box.height();
    }

    private static PageText page(int rotation, Placed... texts) {
        return PageText.of(TestPdfs.withTexts(rotation, List.of(texts)), Duration.ofSeconds(30))
                .getFirst();
    }
}
