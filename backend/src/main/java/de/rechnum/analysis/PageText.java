package de.rechnum.analysis;

import de.rechnum.analysis.CannotBeAnalysed.Reason;
import de.rechnum.analysis.FileInspection.Effort;
import java.io.IOException;
import java.io.Writer;
import java.text.Normalizer;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.contentstream.operator.Operator;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.pdfbox.text.TextPosition;

/**
 * The characters of one page with where each stands, for pages that carry text (ADR 0040). Positions are fractions of
 * the page's width and height from its top left corner, as the page is shown, so they hold at any zoom.
 *
 * <p>The characters come in two orders. As a person reads the page, line by line across its whole width: there a value
 * beside its label is one run. And as the file draws them, block by block: there a name that wraps to a second line
 * stays one run, where reading across the page puts the neighbouring column's line in between.
 */
final class PageText {

    // The characters kept of one file. An invoice page has a few thousand; a file with more than this is made to
    // exhaust the memory of whoever keeps them, which the inspection, keeping nothing, does not notice.
    static final int MAX_CHARACTERS = 500_000;

    private final Run asRead;
    private final Run asDrawn;

    private PageText(List<Character> asRead, List<Character> asDrawn) {
        this.asRead = new Run(asRead);
        this.asDrawn = new Run(asDrawn);
    }

    /**
     * @param text what the character reads as; a ligature reads as its letters
     * @param word counts the words of the page: characters of one word share it
     */
    record Character(String text, int word, double x, double y, double width, double height) {}

    /**
     * Characters in one order, and the same as one text without spaces, in which a printed text is looked for.
     *
     * @param letters every character's letters, one after the other
     * @param from for each letter the index of the character it came from
     */
    record Run(List<Character> characters, String letters, int[] from) {

        Run(List<Character> characters) {
            this(characters, letters(characters), from(characters));
        }

        private static String letters(List<Character> characters) {
            var letters = new StringBuilder();
            characters.forEach(character -> letters.append(character.text()));
            return letters.toString();
        }

        private static int[] from(List<Character> characters) {
            var from = new ArrayList<Integer>();
            for (var index = 0; index < characters.size(); index++) {
                for (var letter = 0; letter < characters.get(index).text().length(); letter++) {
                    from.add(index);
                }
            }
            return from.stream().mapToInt(Integer::intValue).toArray();
        }
    }

    /** As a person reads the page. */
    Run asRead() {
        return asRead;
    }

    /** As the file draws the page. */
    Run asDrawn() {
        return asDrawn;
    }

    /** Whether the page is a picture, such as a scan: it shows no character. */
    boolean isPicture() {
        return asRead.characters().isEmpty();
    }

    /**
     * The pages of a file. Only for a file the inspection has let through. Reading every character is bounded here,
     * since the inspection stops at a page's first one: what comes after it is read here for the first time.
     *
     * @throws CannotBeAnalysed if following the file's drawing takes more, or the file shows more characters, than the
     *     analysis allows, or a page cannot be read to its end
     */
    static List<PageText> of(byte[] file, Duration time) {
        try (var pdf = Loader.loadPDF(file, "")) {
            var effort = new Effort(time);
            var kept = new int[1];
            var pages = new ArrayList<PageText>();
            // The pages there are, not the number the file states (ADR 0040).
            for (var shown : pdf.getPages()) {
                if (pages.size() == FileInspection.MAX_PAGES) {
                    break;
                }
                pages.add(new Reader(effort, kept).read(pdf, pages.size() + 1, shown));
            }
            return pages;
        } catch (CannotBeAnalysed e) {
            throw e;
        } catch (IOException | RuntimeException e) {
            // The reader gives the same answer for the same bytes: trying again cures nothing (ADR 0040).
            throw new CannotBeAnalysed(Reason.BROKEN, e);
        }
    }

    /** Collects a page's characters word by word, in the order a person reads them and in the order they are drawn. */
    private static final class Reader extends PDFTextStripper {

        private final Effort effort;
        // Over all pages of the file.
        private final int[] kept;
        private final Map<TextPosition, Integer> drawn = new IdentityHashMap<>();
        private final List<Character> asRead = new ArrayList<>();
        private final List<Integer> drawnAt = new ArrayList<>();
        private int word;
        private int turned;
        private float width;
        private float height;

        Reader(Effort effort, int[] kept) {
            this.effort = effort;
            this.kept = kept;
            // By where the text stands, not by the order it was drawn in.
            setSortByPosition(true);
        }

        PageText read(PDDocument pdf, int page, PDPage shown) throws IOException {
            turned = Math.floorMod(shown.getRotation(), 360);
            // As the page is shown: a page turned on its side is as wide as its paper is high.
            var paper = shown.getCropBox();
            width = turned % 180 == 0 ? paper.getWidth() : paper.getHeight();
            height = turned % 180 == 0 ? paper.getHeight() : paper.getWidth();
            setStartPage(page);
            setEndPage(page);
            writeText(pdf, Writer.nullWriter());
            var order = new ArrayList<Integer>();
            for (var index = 0; index < asRead.size(); index++) {
                order.add(index);
            }
            order.sort(Comparator.comparing(drawnAt::get));
            return new PageText(asRead, order.stream().map(asRead::get).toList());
        }

        @Override
        protected void processOperator(Operator operator, List<COSBase> operands) throws IOException {
            effort.spend();
            super.processOperator(operator, operands);
        }

        @Override
        protected void processTextPosition(TextPosition text) {
            // One instruction can show any number of characters, and each is kept from here on.
            effort.spend();
            if (++kept[0] > MAX_CHARACTERS) {
                throw new CannotBeAnalysed(Reason.TOO_LARGE);
            }
            drawn.put(text, drawn.size());
            super.processTextPosition(text);
        }

        // Called once per run of characters without a gap between them.
        @Override
        protected void writeString(String text, List<TextPosition> positions) {
            for (var position : positions) {
                var letters = position.getUnicode() == null
                        ? ""
                        : Printed.plain(Normalizer.normalize(position.getUnicode(), Normalizer.Form.NFKC))
                                .replace(" ", "");
                if (letters.isEmpty()) {
                    // A printed space, of whatever kind, ends a word as a gap does.
                    word++;
                    continue;
                }
                var box = box(position);
                asRead.add(
                        new Character(letters, word, box[0] / width, box[1] / height, box[2] / width, box[3] / height));
                drawnAt.add(drawn.getOrDefault(position, drawn.size()));
            }
            word++;
        }

        /**
         * The box of a character on the page as it is shown: left, top, width, height. A character starts at a point,
         * runs a length along its line and stands a height above it; which way the line runs on the shown page follows
         * from how the page is turned and how the text is turned on it. Text printed to read upright on a page stored
         * turned runs to the right like any other.
         */
        private double[] box(TextPosition position) {
            var x = position.getX();
            var y = position.getY();
            var runs = position.getWidthDirAdj();
            var stands = position.getHeightDir();
            return switch (Math.floorMod(Math.round(position.getDir()) - turned, 360)) {
                // The line runs up the shown page.
                case 90 -> new double[] {x - stands, y - runs, stands, runs};
                // To the left: upside down.
                case 180 -> new double[] {x - runs, y, runs, stands};
                // Down the shown page.
                case 270 -> new double[] {x, y, stands, runs};
                default -> new double[] {x, y - stands, runs, stands};
            };
        }
    }
}
