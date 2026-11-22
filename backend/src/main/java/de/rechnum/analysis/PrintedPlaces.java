package de.rechnum.analysis;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import org.jspecify.annotations.Nullable;

/**
 * Finds a printed text on a page: the evidence that a value the model reported is printed at all, and where to
 * highlight it. Spaces do not count, since a file's text and what the model read differ in them; everything else has to
 * be there character for character.
 */
final class PrintedPlaces {

    // The places of one text that are looked at. A value stands on a page a few times; a page that repeats it without
    // end is made to keep whoever compares the places busy, and the first ones answer as well.
    static final int MAX_PLACES = 100;

    // A text shorter than this is found only as whole words: "DE" stands inside every German VAT id and IBAN, and
    // finding it there would confirm a country that is printed nowhere.
    private static final int SHORTEST_PART_OF_A_WORD = 3;

    private PrintedPlaces() {}

    /** @param x from the page's left edge, as a fraction of its width; the same for the others */
    record Box(double x, double y, double width, double height) {

        // Whether this box, as a label, stands before the other on its line or right above it.
        private boolean labels(Box value) {
            var sameLine = Math.abs(y + height / 2 - value.y - value.height / 2) < Math.max(height, value.height);
            var above = y + height <= value.y + value.height / 2
                    && value.y - (y + height) < 3 * Math.max(height, value.height)
                    && x < value.x + value.width
                    && value.x < x + width;
            return sameLine ? x < value.x : above;
        }

        private double distanceTo(Box other) {
            return Math.hypot(x + width / 2 - other.x - other.width / 2, y + height / 2 - other.y - other.height / 2);
        }
    }

    /**
     * Where the text stands on the page. Of several places, one that is whole words wins over one inside a longer word
     * or number. Then the first one that has its label before it on the line or right above it, as a form prints a
     * value; a label in a sentence further down ("please state the Rechnungsnummer RE-…") names the same value again
     * and is not where a person looks for it. Without such a place, the one nearest to a label.
     */
    static Optional<Box> find(PageText page, String text, @Nullable String label) {
        var places = places(page, text);
        if (places.isEmpty()) {
            return Optional.empty();
        }
        var whole = places.stream().filter(Place::wholeWords).toList();
        var candidates = whole.isEmpty() ? places : whole;
        var labels = label == null ? List.<Place>of() : places(page, label);
        if (labels.isEmpty()) {
            return Optional.of(candidates.getFirst().box());
        }
        return candidates.stream()
                .filter(place -> labels.stream().anyMatch(at -> at.box().labels(place.box())))
                .findFirst()
                .or(() -> candidates.stream()
                        .min(Comparator.comparingDouble(place -> labels.stream()
                                .mapToDouble(at -> place.box().distanceTo(at.box()))
                                .min()
                                .orElseThrow())))
                .map(Place::box);
    }

    private record Place(Box box, boolean wholeWords) {}

    // As the page is read; if the text is not there, as the page is drawn, where a text that wraps is one run.
    private static List<Place> places(PageText page, String text) {
        var sought = plain(text);
        if (sought.isEmpty()) {
            return List.of();
        }
        // A text printed with spaces may wrap to the next line; one without is a single number or word.
        var mayWrap = Printed.plain(text).contains(" ");
        var places = places(page.asRead(), sought, mayWrap);
        return places.isEmpty() ? places(page.asDrawn(), sought, mayWrap) : places;
    }

    private static List<Place> places(PageText.Run run, String sought, boolean mayWrap) {
        var places = new ArrayList<Place>();
        var characters = run.characters();
        for (var at = run.letters().indexOf(sought);
                at >= 0 && places.size() < MAX_PLACES;
                at = run.letters().indexOf(sought, at + 1)) {
            var first = run.from()[at];
            var last = run.from()[at + sought.length() - 1];
            // A word ends at a space and at a mark: "GmbH," ends with the H.
            var startsAWord = first == 0
                    || characters.get(first - 1).word() != characters.get(first).word()
                    || isMark(characters.get(first - 1));
            var endsAWord = last == characters.size() - 1
                    || characters.get(last + 1).word() != characters.get(last).word()
                    || isMark(characters.get(last + 1));
            var withinOneWord =
                    characters.get(first).word() == characters.get(last).word();
            var found = characters.subList(first, last + 1);
            // Whole words, or a part of one word that is long enough to mean something. Not the end of one word and
            // the start of the next, and not a number put together from the end of one line and the start of the
            // next: those only happen to stand side by side.
            var whole = startsAWord && endsAWord && (withinOneWord || mayWrap || onOneLine(found));
            if (whole || withinOneWord && sought.length() >= SHORTEST_PART_OF_A_WORD) {
                places.add(new Place(box(found), whole));
            }
        }
        return places;
    }

    private static boolean isMark(PageText.Character character) {
        return character.text().codePoints().noneMatch(java.lang.Character::isLetterOrDigit);
    }

    // By the characters' tops, as lines run on an upright page.
    private static boolean onOneLine(List<PageText.Character> characters) {
        var first = characters.getFirst();
        return characters.stream()
                .allMatch(character ->
                        Math.abs(character.y() - first.y()) < Math.max(character.height(), first.height()));
    }

    private static Box box(List<PageText.Character> characters) {
        var left = characters.stream().mapToDouble(PageText.Character::x).min().orElseThrow();
        var top = characters.stream().mapToDouble(PageText.Character::y).min().orElseThrow();
        var right =
                characters.stream().mapToDouble(c -> c.x() + c.width()).max().orElseThrow();
        var bottom =
                characters.stream().mapToDouble(c -> c.y() + c.height()).max().orElseThrow();
        return new Box(left, top, right - left, bottom - top);
    }

    // Without spaces, with plain hyphens, and with ligatures as their letters: how a file's text and the model's
    // reading of the page agree. The page's characters are kept this way already.
    private static String plain(String text) {
        return Printed.plain(Normalizer.normalize(text, Normalizer.Form.NFKC)).replace(" ", "");
    }
}
