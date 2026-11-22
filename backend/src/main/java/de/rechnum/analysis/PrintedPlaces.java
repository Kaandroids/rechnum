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

    private static List<Place> places(PageText page, String text) {
        var sought = plain(text);
        var places = new ArrayList<Place>();
        if (sought.isEmpty()) {
            return places;
        }
        // The page as one text without spaces, and for each of its letters the character it came from.
        var letters = new StringBuilder();
        var from = new ArrayList<Integer>();
        var characters = page.characters();
        for (var index = 0; index < characters.size(); index++) {
            var read = plain(characters.get(index).text());
            letters.append(read);
            for (var letter = 0; letter < read.length(); letter++) {
                from.add(index);
            }
        }
        for (var at = letters.indexOf(sought); at >= 0; at = letters.indexOf(sought, at + 1)) {
            var first = from.get(at);
            var last = from.get(at + sought.length() - 1);
            places.add(new Place(
                    box(characters.subList(first, last + 1)),
                    (first == 0
                                    || characters.get(first - 1).word()
                                            != characters.get(first).word())
                            && (last == characters.size() - 1
                                    || characters.get(last + 1).word()
                                            != characters.get(last).word())));
        }
        return places;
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
    // reading of the page agree.
    private static String plain(String text) {
        return Printed.plain(Normalizer.normalize(text, Normalizer.Form.NFKC)).replace(" ", "");
    }
}
