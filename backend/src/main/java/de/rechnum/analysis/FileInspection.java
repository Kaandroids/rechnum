package de.rechnum.analysis;

import de.rechnum.analysis.CannotBeAnalysed.Reason;
import de.rechnum.analysis.StepDescription.Kind;
import de.rechnum.document.DocumentFiles;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.contentstream.operator.Operator;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.encryption.InvalidPasswordException;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.pdfbox.text.TextPosition;
import org.springframework.stereotype.Component;

/**
 * The first step of a run: does the file open, how many pages has it, and which of them carry text (ADR 0040). The file
 * is only read: nothing is rendered, no script in it runs and nothing it refers to is fetched.
 */
@Component
class FileInspection implements AnalysisStep {

    // The limits a user meets: 20 MB at the upload (ADR 0031) and this number of pages. An invoice has a few pages; a
    // longer file is a collection that belongs split up, each page costs a model's reading later, and the user is
    // told right after the upload.
    static final int MAX_PAGES = 50;

    // The limits below are no rules for documents but guards against files made to exhaust whoever reads them; a
    // document made to be read stays far below each of them.

    // What a file's content may unpack to, pictures left out: they are never unpacked here. A file of at most 20 MB
    // (ADR 0031) that unpacks to more is made to exhaust whoever reads it.
    static final long MAX_UNPACKED_BYTES = 64L * 1024 * 1024;

    // What drawing the pages may take, as far as it is followed to find text. A few drawing instructions can repeat
    // others without end; a document made to be read stays far below both.
    static final long MAX_INSTRUCTIONS = 2_000_000;
    static final Duration MAX_TIME = Duration.ofSeconds(60);

    private final DocumentFiles files;

    FileInspection(DocumentFiles files) {
        this.files = files;
    }

    @Override
    public String id() {
        return "inspect";
    }

    @Override
    public int version() {
        return 1;
    }

    @Override
    public StepDescription description() {
        return new StepDescription(
                Kind.CODE,
                "Opens the file: does it open, how many pages, which carry text.",
                List.of(),
                List.of("page count", "pages with text", "whether the file is encrypted"));
    }

    @Override
    public Object run(StepContext context) {
        byte[] file;
        try (var content = files.open(context.organizationId(), context.documentId())) {
            file = content.readAllBytes();
        } catch (IOException e) {
            // Cloud Storage not answering may pass: an ordinary failure, tried again.
            throw new UncheckedIOException(e);
        }
        return inspect(file);
    }

    /** @throws CannotBeAnalysed if the file is encrypted, broken or over a limit */
    static Inspection inspect(byte[] file) {
        return inspect(file, MAX_TIME);
    }

    static Inspection inspect(byte[] file, Duration time) {
        try (var pdf = load(file)) {
            var pages = count(pdf);
            if (pages == 0) {
                throw new CannotBeAnalysed(Reason.BROKEN);
            }
            if (pages > MAX_PAGES) {
                throw new CannotBeAnalysed(Reason.TOO_MANY_PAGES);
            }
            UnpackedContent.refuseOver(MAX_UNPACKED_BYTES, pdf);
            var effort = new Effort(System.nanoTime() + time.toNanos());
            var pagesWithText = new ArrayList<Integer>();
            for (var page = 1; page <= pages; page++) {
                // A page without a single instruction costs time too.
                effort.spend();
                if (new TextOnPage(effort).isOn(pdf, page)) {
                    pagesWithText.add(page);
                }
            }
            return new Inspection(pages, pagesWithText, pdf.isEncrypted());
        } catch (CannotBeAnalysed e) {
            throw e;
        } catch (IOException | RuntimeException e) {
            // The reader gives the same answer for the same bytes: trying again cures nothing. What it said is kept
            // with the step, to tell a damaged file from a fault of the reader.
            throw new CannotBeAnalysed(Reason.BROKEN, e);
        }
    }

    private static PDDocument load(byte[] file) throws IOException {
        try {
            return Loader.loadPDF(file, "");
        } catch (InvalidPasswordException e) {
            throw new CannotBeAnalysed(Reason.ENCRYPTED);
        } catch (IOException e) {
            // Encrypted in a way the reader does not open at all, such as for a certificate: it fails as if the
            // file were damaged, but the file says that it is encrypted.
            if (new String(file, StandardCharsets.ISO_8859_1).contains("/Encrypt")) {
                throw new CannotBeAnalysed(Reason.ENCRYPTED, e);
            }
            throw e;
        }
    }

    /** The pages there are, not the number the file states: that is whatever its author wrote. */
    private static int count(PDDocument pdf) {
        var pages = 0;
        for (var page = pdf.getPages().iterator(); page.hasNext() && pages <= MAX_PAGES; page.next()) {
            pages++;
        }
        return pages;
    }

    /** What finding text has taken so far, over all pages of a file. */
    private static final class Effort {

        private final long deadline;
        private long instructions;

        Effort(long deadline) {
            this.deadline = deadline;
        }

        void spend() {
            if (++instructions > MAX_INSTRUCTIONS || System.nanoTime() - deadline > 0) {
                throw new CannotBeAnalysed(Reason.TOO_LARGE);
            }
        }
    }

    /**
     * Follows a page's drawing instructions until the first character that is not a blank: the step only has to know
     * whether a page carries text, and what is not read cannot be made costly.
     */
    private static final class TextOnPage extends PDFTextStripper {

        private final Effort effort;

        TextOnPage(Effort effort) {
            this.effort = effort;
        }

        boolean isOn(PDDocument pdf, int page) throws IOException {
            setStartPage(page);
            setEndPage(page);
            try {
                writeText(pdf, Writer.nullWriter());
                return false;
            } catch (Found e) {
                return true;
            }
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
            if (text.getUnicode() != null && !text.getUnicode().isBlank()) {
                throw new Found();
            }
        }

        private static final class Found extends RuntimeException {}
    }

    /**
     * @param pagesWithText the numbers of the pages that carry text, from 1; the others are images, such as scans
     * @param encrypted whether the file is encrypted but opens without a password
     */
    record Inspection(int pages, List<Integer> pagesWithText, boolean encrypted) {}
}
