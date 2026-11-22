package de.rechnum.analysis;

import de.rechnum.analysis.FileInspection.Effort;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.io.Writer;
import java.text.Normalizer;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.contentstream.operator.Operator;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.pdfbox.text.TextPosition;

/**
 * The characters of one page with where each stands, for pages that carry text (ADR 0040). Positions are fractions of
 * the page's width and height from its top left corner, as the page is shown, so they hold at any zoom.
 *
 * @param characters in reading order; empty for a page that is a picture
 */
record PageText(List<Character> characters) {

    /**
     * @param text what the character reads as; a ligature reads as its letters
     * @param word counts the words of the page: characters of one word share it
     */
    record Character(String text, int word, double x, double y, double width, double height) {}

    /**
     * The pages of a file. Only for a file the inspection has let through; reading every character is still bounded,
     * since the inspection stops at a page's first one.
     *
     * @throws CannotBeAnalysed if following the file's drawing takes more than the analysis allows
     */
    static List<PageText> of(byte[] file, Duration time) {
        try (var pdf = Loader.loadPDF(file, "")) {
            var effort = new Effort(time);
            var pages = new ArrayList<PageText>();
            for (var page = 1; page <= pdf.getNumberOfPages(); page++) {
                pages.add(new PageText(new Reader(effort).read(pdf, page)));
            }
            return pages;
        } catch (IOException e) {
            // The inspection read the same bytes; a failure here is the storage's or a fault, and may pass.
            throw new UncheckedIOException(e);
        }
    }

    /** Collects a page's characters word by word, in the order a person reads them. */
    private static final class Reader extends PDFTextStripper {

        private final Effort effort;
        private final List<Character> characters = new ArrayList<>();
        private int word;
        private int turned;
        private float width;
        private float height;

        Reader(Effort effort) {
            this.effort = effort;
            // By where the text stands, not by the order it was drawn in.
            setSortByPosition(true);
        }

        List<Character> read(PDDocument pdf, int page) throws IOException {
            var shown = pdf.getPage(page - 1);
            turned = Math.floorMod(shown.getRotation(), 360);
            // As the page is shown: a page turned on its side is as wide as its paper is high.
            var paper = shown.getCropBox();
            width = turned % 180 == 0 ? paper.getWidth() : paper.getHeight();
            height = turned % 180 == 0 ? paper.getHeight() : paper.getWidth();
            setStartPage(page);
            setEndPage(page);
            writeText(pdf, Writer.nullWriter());
            return characters;
        }

        @Override
        protected void processOperator(Operator operator, List<COSBase> operands) throws IOException {
            effort.spend();
            super.processOperator(operator, operands);
        }

        @Override
        protected void processTextPosition(TextPosition text) {
            // One instruction can show any number of characters.
            effort.spend();
            super.processTextPosition(text);
        }

        // Called once per run of characters without a gap between them.
        @Override
        protected void writeString(String text, List<TextPosition> positions) {
            for (var position : positions) {
                var unicode = position.getUnicode();
                if (unicode == null || unicode.isBlank()) {
                    // A printed space ends a word as a gap does.
                    word++;
                    continue;
                }
                // Where the character starts on the page as it is shown, the length it runs and how high it stands.
                var x = position.getX();
                var y = position.getY();
                var runs = position.getWidthDirAdj();
                var stands = position.getHeightDir();
                // On an upright page a character runs to the right and stands up from its baseline; on a page shown
                // turned, the same character runs down, to the left or up.
                var box = switch (turned) {
                    case 90 -> new double[] {x, y, stands, runs};
                    case 180 -> new double[] {x - runs, y, runs, stands};
                    case 270 -> new double[] {x - stands, y - runs, stands, runs};
                    default -> new double[] {x, y - stands, runs, stands};
                };
                characters.add(new Character(
                        Normalizer.normalize(unicode, Normalizer.Form.NFKC),
                        word,
                        box[0] / width,
                        box[1] / height,
                        box[2] / width,
                        box[3] / height));
            }
            word++;
        }
    }
}
