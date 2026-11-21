package de.rechnum.analysis;

import de.rechnum.analysis.CannotBeAnalysed.Reason;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayDeque;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSObject;
import org.apache.pdfbox.cos.COSStream;
import org.apache.pdfbox.filter.FilterFactory;
import org.apache.pdfbox.pdmodel.PDDocument;

/**
 * Measures what a file's packed parts unpack to before its pages are read, because the reader unpacks a part whole into
 * memory and offers no limit for it (ADR 0040). The parts are unpacked into nothing and counted.
 *
 * <p>Pictures are left out, since reading the pages never unpacks them and a scanned page is tens of megabytes. What a
 * part is, is not taken from its own label, which the file's author writes: a part counts as a picture only if nothing
 * in the file uses it as anything else.
 *
 * <p>This bounds what reading the pages unpacks, not the reader itself: what it unpacks while opening the file cannot
 * be bounded from outside. For that, files are read by the worker and attempts are counted before a step starts.
 */
final class UnpackedContent {

    // The filters that pack text, fonts and other content. A part that is no picture and uses another one is not
    // what a program writing PDFs makes.
    private static final Set<COSName> FILTERS = Set.of(
            COSName.FLATE_DECODE,
            COSName.FLATE_DECODE_ABBREVIATION,
            COSName.LZW_DECODE,
            COSName.LZW_DECODE_ABBREVIATION,
            COSName.ASCII85_DECODE,
            COSName.ASCII85_DECODE_ABBREVIATION,
            COSName.ASCII_HEX_DECODE,
            COSName.ASCII_HEX_DECODE_ABBREVIATION,
            COSName.RUN_LENGTH_DECODE,
            COSName.RUN_LENGTH_DECODE_ABBREVIATION,
            COSName.CRYPT);

    // Where a picture names the pictures that belong to it: where it is see-through, and its small preview.
    private static final Set<COSName> PICTURES_OF_A_PICTURE = Set.of(COSName.SMASK, COSName.MASK, COSName.THUMB);

    private UnpackedContent() {}

    /**
     * @throws CannotBeAnalysed if the file's content, without its pictures, unpacks to more than the limit, or a part
     *     of it is packed in a way only pictures are
     */
    static void refuseOver(long limit, PDDocument pdf) throws IOException {
        var left = new long[] {limit};
        var sizes = new IdentityHashMap<COSStream, Long>();
        for (var part : partsReadAsContent(pdf)) {
            sizes.put(part, measure(part, left));
        }
        // A page may name the same part many times, and the reader unpacks it each time.
        var named = new IdentityHashMap<COSStream, Boolean>();
        for (var page : pdf.getPages()) {
            for (var contents = page.getContentStreams(); contents.hasNext(); ) {
                var part = contents.next().getCOSObject();
                if (named.put(part, true) != null) {
                    left[0] -= sizes.getOrDefault(part, 0L);
                    if (left[0] < 0) {
                        throw new CannotBeAnalysed(Reason.TOO_LARGE);
                    }
                }
            }
        }
    }

    /**
     * Every part of the file that something uses as other than a picture: all parts reached from the file's root,
     * except those that are labelled as pictures and are only ever listed among a page's pictures and forms or named by
     * a picture as belonging to it.
     */
    private static Set<COSStream> partsReadAsContent(PDDocument pdf) {
        var content = java.util.Collections.newSetFromMap(new IdentityHashMap<COSStream, Boolean>());
        // How a part was reached already: bit 1 for "as a listed picture or form", bit 2 for "is such a list".
        Map<COSBase, Integer> reached = new IdentityHashMap<>();
        var open = new ArrayDeque<Reached>();
        open.push(new Reached(pdf.getDocument().getTrailer(), false, false));
        while (!open.isEmpty()) {
            var next = open.pop();
            var value = next.value() instanceof COSObject reference ? reference.getObject() : next.value();
            if (value == null) {
                continue;
            }
            var way = 1 << ((next.listed() ? 1 : 0) + (next.list() ? 2 : 0));
            var ways = reached.getOrDefault(value, 0);
            if ((ways & way) != 0) {
                continue;
            }
            reached.put(value, ways | way);
            if (value instanceof COSStream part
                    && !(next.listed() && COSName.IMAGE.equals(part.getCOSName(COSName.SUBTYPE)))) {
                content.add(part);
            }
            if (value instanceof COSDictionary dictionary) {
                for (var entry : dictionary.entrySet()) {
                    open.push(new Reached(
                            entry.getValue(),
                            next.list() || PICTURES_OF_A_PICTURE.contains(entry.getKey()),
                            COSName.XOBJECT.equals(entry.getKey())));
                }
            } else if (value instanceof COSArray array) {
                for (var member : array) {
                    open.push(new Reached(member, false, false));
                }
            }
        }
        return content;
    }

    /**
     * @param listed whether the value was found where pictures are named: in a list of pictures and forms, or by a
     *     picture as belonging to it
     * @param list whether the value is such a list
     */
    private record Reached(COSBase value, boolean listed, boolean list) {}

    private static long measure(COSStream part, long[] left) throws IOException {
        var filters = part.getFilters() instanceof COSArray several
                ? several.toList()
                : part.getFilters() == null ? List.<COSBase>of() : List.of(part.getFilters());
        if (filters.isEmpty()) {
            return 0;
        }
        if (!FILTERS.containsAll(filters)) {
            throw new CannotBeAnalysed(Reason.BROKEN);
        }
        var before = left[0];
        try (var packed = part.createRawInputStream()) {
            InputStream content = packed;
            for (var filter = 0; filter < filters.size(); filter++) {
                // Only what a further filter still has to read is kept, and no more of it than the limit.
                var last = filter == filters.size() - 1;
                var unpacked = new Counted(last ? left : new long[] {left[0]}, !last);
                FilterFactory.INSTANCE.getFilter((COSName) filters.get(filter)).decode(content, unpacked, part, filter);
                content = new ByteArrayInputStream(unpacked.toByteArray());
            }
        } catch (TooMuch e) {
            throw new CannotBeAnalysed(Reason.TOO_LARGE);
        } catch (IOException e) {
            // A part that does not unpack: if reading the pages needs it, that fails and says so.
        }
        return before - left[0];
    }

    /** Counts what is written to it against what is left of the limit. */
    private static final class Counted extends ByteArrayOutputStream {

        private final long[] left;
        private final boolean kept;

        Counted(long[] left, boolean kept) {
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
}
