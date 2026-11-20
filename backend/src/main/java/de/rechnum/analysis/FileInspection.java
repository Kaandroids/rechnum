package de.rechnum.analysis;

import de.rechnum.analysis.CannotBeAnalysed.Reason;
import de.rechnum.analysis.StepDescription.Kind;
import de.rechnum.document.DocumentFiles;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSStream;
import org.apache.pdfbox.filter.FilterFactory;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.encryption.InvalidPasswordException;
import org.apache.pdfbox.text.PDFTextStripper;
import org.springframework.stereotype.Component;

/**
 * The first step of a run: does the file open, how many pages has it, and which of them carry text (ADR 0040). The file
 * is only read: nothing is rendered, no script in it runs and nothing it refers to is fetched.
 */
@Component
class FileInspection implements AnalysisStep {

    // An invoice has a few pages; a file with more is a collection that belongs split up, and each page costs a
    // model's reading later.
    static final int MAX_PAGES = 100;

    // What a file's content may unpack to, pictures left out: they are never unpacked here. A file of at most 20 MB
    // (ADR 0031) that unpacks to more is made to exhaust whoever reads it.
    static final long MAX_UNPACKED_BYTES = 64L * 1024 * 1024;

    // The filters that pack text, fonts and other content. Those for pictures need no limit here.
    private static final Set<COSName> UNPACKING = Set.of(
            COSName.FLATE_DECODE,
            COSName.FLATE_DECODE_ABBREVIATION,
            COSName.LZW_DECODE,
            COSName.LZW_DECODE_ABBREVIATION,
            COSName.ASCII85_DECODE,
            COSName.ASCII85_DECODE_ABBREVIATION,
            COSName.ASCII_HEX_DECODE,
            COSName.ASCII_HEX_DECODE_ABBREVIATION,
            COSName.RUN_LENGTH_DECODE,
            COSName.RUN_LENGTH_DECODE_ABBREVIATION);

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
        try (var pdf = Loader.loadPDF(file, "")) {
            var pages = pdf.getNumberOfPages();
            if (pages == 0) {
                throw new CannotBeAnalysed(Reason.BROKEN);
            }
            if (pages > MAX_PAGES) {
                throw new CannotBeAnalysed(Reason.TOO_MANY_PAGES);
            }
            refuseIfItUnpacksToTooMuch(pdf);
            var pagesWithText = new ArrayList<Integer>();
            var text = new PDFTextStripper();
            for (var page = 1; page <= pages; page++) {
                text.setStartPage(page);
                text.setEndPage(page);
                if (!text.getText(pdf).isBlank()) {
                    pagesWithText.add(page);
                }
            }
            return new Inspection(pages, pagesWithText, pdf.isEncrypted());
        } catch (InvalidPasswordException e) {
            throw new CannotBeAnalysed(Reason.ENCRYPTED);
        } catch (CannotBeAnalysed e) {
            throw e;
        } catch (TooMuch e) {
            throw new CannotBeAnalysed(Reason.TOO_LARGE);
        } catch (IOException | RuntimeException e) {
            // The reader gives the same answer for the same bytes: trying again cures nothing.
            throw new CannotBeAnalysed(Reason.BROKEN);
        }
    }

    /**
     * The reader unpacks a packed part of a file whole into memory, so the parts are measured first, into nothing. This
     * bounds what reading the pages unpacks, not the reader itself: what it unpacks while opening the file cannot be
     * bounded from outside, which is why files are read by the worker and attempts are counted before a step starts
     * (ADR 0040).
     */
    private static void refuseIfItUnpacksToTooMuch(PDDocument pdf) throws IOException {
        var left = new long[] {MAX_UNPACKED_BYTES};
        for (var key : pdf.getDocument().getXrefTable().keySet()) {
            if (pdf.getDocument().getObjectFromPool(key).getObject() instanceof COSStream part
                    && !COSName.IMAGE.equals(part.getCOSName(COSName.SUBTYPE))) {
                measure(part, left);
            }
        }
    }

    private static void measure(COSStream part, long[] left) throws IOException {
        var filters = part.getFilters() instanceof COSArray several
                ? several.toList()
                : part.getFilters() == null ? List.<COSBase>of() : List.of(part.getFilters());
        if (filters.isEmpty() || !UNPACKING.containsAll(filters)) {
            return;
        }
        try (var packed = part.createRawInputStream()) {
            InputStream content = packed;
            for (var filter = 0; filter < filters.size(); filter++) {
                // Only what a further filter still has to read is kept, and no more of it than the limit.
                var last = filter == filters.size() - 1;
                var unpacked = new Measured(left, !last);
                FilterFactory.INSTANCE.getFilter((COSName) filters.get(filter)).decode(content, unpacked, part, filter);
                content = new ByteArrayInputStream(unpacked.toByteArray());
            }
        } catch (TooMuch e) {
            throw new CannotBeAnalysed(Reason.TOO_LARGE);
        } catch (IOException e) {
            // A part that does not unpack: if reading the pages needs it, that fails and says so.
        }
    }

    /** Counts what is written to it against what is left of the limit. */
    private static final class Measured extends ByteArrayOutputStream {

        private final long[] left;
        private final boolean kept;

        Measured(long[] left, boolean kept) {
            this.left = left;
            this.kept = kept;
        }

        @Override
        public void write(int b) {
            count(1);
            if (kept) {
                super.write(b);
            }
        }

        @Override
        public void write(byte[] bytes, int offset, int length) {
            count(length);
            if (kept) {
                super.write(bytes, offset, length);
            }
        }

        private void count(int bytes) {
            left[0] -= bytes;
            if (left[0] < 0) {
                throw new TooMuch();
            }
        }
    }

    private static final class TooMuch extends RuntimeException {}

    /**
     * @param pagesWithText the numbers of the pages that carry text, from 1; the others are images, such as scans
     * @param encrypted whether the file is encrypted but opens without a password
     */
    record Inspection(int pages, List<Integer> pagesWithText, boolean encrypted) {}
}
