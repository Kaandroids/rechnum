package de.rechnum.analysis;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.List;
import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.common.PDStream;
import org.apache.pdfbox.pdmodel.encryption.AccessPermission;
import org.apache.pdfbox.pdmodel.encryption.StandardProtectionPolicy;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.graphics.form.PDFormXObject;
import org.apache.pdfbox.pdmodel.graphics.image.JPEGFactory;
import org.apache.pdfbox.pdmodel.graphics.image.LosslessFactory;
import org.apache.pdfbox.util.Matrix;

/** PDF files made for the tests of the analysis: nothing in them is a real document. */
final class TestPdfs {

    private TestPdfs() {}

    /** One page per entry: its text, or a picture without text for an empty entry, as a scanned page is. */
    static byte[] withPages(List<String> texts) {
        return write(pdf -> texts.forEach(text -> page(pdf, text)), null, null);
    }

    static byte[] withPages(int count) {
        return write(
                pdf -> {
                    for (var page = 0; page < count; page++) {
                        pdf.addPage(new PDPage());
                    }
                },
                null,
                null);
    }

    /** One page holding one picture of the given width and height, as a scanner makes them. */
    static byte[] withPicture(int side) {
        return write(
                pdf -> {
                    var page = new PDPage();
                    pdf.addPage(page);
                    try (var content = new PDPageContentStream(pdf, page)) {
                        var picture = new java.awt.image.BufferedImage(
                                side, side, java.awt.image.BufferedImage.TYPE_3BYTE_BGR);
                        content.drawImage(LosslessFactory.createFromImage(pdf, picture), 0, 0, 595, 842);
                    } catch (IOException e) {
                        throw new UncheckedIOException(e);
                    }
                },
                null,
                null);
    }

    /** So many pages, in a file that states another number of them. */
    static byte[] withPagesButStating(int pages, int stated) {
        return write(
                pdf -> {
                    for (var page = 0; page < pages; page++) {
                        page(pdf, "Seite " + (page + 1));
                    }
                    pdf.getPages().getCOSObject().setInt(COSName.COUNT, stated);
                },
                null,
                null);
    }

    /** Encrypted in a way the reader has no means to open, as a file encrypted for a certificate is. */
    static byte[] lockedInAWayTheReaderDoesNotKnow() {
        var locked = new String(lockedWithPassword(), java.nio.charset.StandardCharsets.ISO_8859_1);
        if (!locked.contains("/Standard")) {
            throw new IllegalStateException("The file does not name its encryption as expected");
        }
        return locked.replace("/Standard", "/Standarx").getBytes(java.nio.charset.StandardCharsets.ISO_8859_1);
    }

    /**
     * One page with a see-through picture, as a logo often is: the picture comes with a second one saying where it is
     * see-through. Packed as a photo, or without loss.
     */
    static byte[] withSeeThroughPicture(int side, boolean asPhoto) {
        return write(
                pdf -> {
                    var page = new PDPage();
                    pdf.addPage(page);
                    try (var content = new PDPageContentStream(pdf, page)) {
                        var picture = new java.awt.image.BufferedImage(
                                side, side, java.awt.image.BufferedImage.TYPE_4BYTE_ABGR);
                        content.drawImage(
                                asPhoto
                                        ? JPEGFactory.createFromImage(pdf, picture)
                                        : LosslessFactory.createFromImage(pdf, picture),
                                0,
                                0,
                                200,
                                200);
                    } catch (IOException e) {
                        throw new UncheckedIOException(e);
                    }
                },
                null,
                null);
    }

    /** A text and where its first letter stands on an A4 page, in points from the left and from the top. */
    record Placed(String text, float fromLeft, float fromTop) {}

    /**
     * One A4 page stored turned by a quarter, with a text printed to read upright on it as it is shown: how a landscape
     * print is stored. The place is where the text is seen, in points from the shown page's left and top.
     */
    static byte[] withUprightTextOnATurnedPage(String text, float fromLeft, float fromTop) {
        return write(
                pdf -> {
                    var page = new PDPage(PDRectangle.A4);
                    page.setRotation(90);
                    pdf.addPage(page);
                    try (var content = new PDPageContentStream(pdf, page)) {
                        content.beginText();
                        content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 10);
                        // Shown turned a quarter clockwise: a point seen at (left, top) is drawn at (top, left) on
                        // the paper, and the text is drawn turned a quarter the other way.
                        content.setTextMatrix(Matrix.getRotateInstance(Math.PI / 2, fromTop, fromLeft));
                        content.showText(text);
                        content.endText();
                    } catch (IOException e) {
                        throw new UncheckedIOException(e);
                    }
                },
                null,
                null);
    }

    /** One A4 page with the texts where they are placed, turned by the given degrees as a landscape scan is. */
    static byte[] withTexts(int rotation, List<Placed> texts) {
        return write(
                pdf -> {
                    var page = new PDPage(PDRectangle.A4);
                    page.setRotation(rotation);
                    pdf.addPage(page);
                    try (var content = new PDPageContentStream(pdf, page)) {
                        for (var placed : texts) {
                            content.beginText();
                            content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 10);
                            content.newLineAtOffset(placed.fromLeft(), PDRectangle.A4.getHeight() - placed.fromTop());
                            content.showText(placed.text());
                            content.endText();
                        }
                    } catch (IOException e) {
                        throw new UncheckedIOException(e);
                    }
                },
                null,
                null);
    }

    /** Asks for a password before it opens. */
    static byte[] lockedWithPassword() {
        return write(pdf -> page(pdf, "Rechnung RE-2026-11-4711"), "owner", "geheim");
    }

    /** Opens without a password; only changing it asks for one. */
    static byte[] protectedAgainstChanges() {
        return write(pdf -> page(pdf, "Rechnung RE-2026-11-4711"), "owner", "");
    }

    /** A small file whose one page unpacks to more than the analysis reads. */
    static byte[] unpackingTo(long bytes) {
        return unpackingTo(bytes, COSName.FLATE_DECODE);
    }

    /** The same, packed twice: what the first unpacking gives is packed again. */
    static byte[] unpackingTwiceTo(long bytes) {
        var filters = new COSArray();
        filters.add(COSName.FLATE_DECODE);
        filters.add(COSName.FLATE_DECODE);
        return unpackingTo(bytes, filters);
    }

    private static byte[] unpackingTo(long bytes, COSBase filters) {
        return write(
                pdf -> {
                    var page = new PDPage();
                    page.setContents(spaces(pdf, bytes, filters));
                    pdf.addPage(page);
                },
                null,
                null);
    }

    /** A page whose content unpacks to the given size and calls itself a picture, to be left out of the measuring. */
    static byte[] unpackingToWhileLabelledAsPicture(long bytes) {
        return write(
                pdf -> {
                    var content = spaces(pdf, bytes, COSName.FLATE_DECODE);
                    content.getCOSObject().setItem(COSName.SUBTYPE, COSName.IMAGE);
                    var page = new PDPage();
                    page.setContents(content);
                    pdf.addPage(page);
                },
                null,
                null);
    }

    /** A page whose content is packed, and before that passed through the filter that changes nothing. */
    static byte[] unpackingBehindAnotherFilterTo(long bytes) {
        var filters = new COSArray();
        filters.add(COSName.CRYPT);
        filters.add(COSName.FLATE_DECODE);
        return unpackingTo(bytes, filters);
    }

    /** A page whose content claims to be packed the way a fax picture is. */
    static byte[] withContentPackedAsAPicture() {
        return write(
                pdf -> {
                    var content = new PDStream(pdf);
                    try (var out = content.getCOSObject().createRawOutputStream()) {
                        out.write(new byte[] {0, 1, 2, 3});
                    } catch (IOException e) {
                        throw new UncheckedIOException(e);
                    }
                    content.getCOSObject().setItem(COSName.FILTER, COSName.CCITTFAX_DECODE);
                    var page = new PDPage();
                    page.setContents(content);
                    pdf.addPage(page);
                },
                null,
                null);
    }

    /** One page that names the same content, of the given unpacked size, so many times. */
    static byte[] namingTheSameContent(int times, long bytes) {
        return write(
                pdf -> {
                    var content = spaces(pdf, bytes, COSName.FLATE_DECODE);
                    var page = new PDPage();
                    page.setContents(java.util.Collections.nCopies(times, content));
                    pdf.addPage(page);
                },
                null,
                null);
    }

    /**
     * A file of a few kilobytes whose page draws a form a thousand times, which draws another a thousand times, which
     * draws a thousand lines: a thousand million instructions.
     */
    static byte[] drawingWithoutEnd() {
        return write(
                pdf -> {
                    var lines = form(pdf, "0 0 m 1 1 l S\n".repeat(1000), null);
                    var forms = form(pdf, "/Inner Do\n".repeat(1000), lines);
                    var page = new PDPage();
                    var resources = new PDResources();
                    resources.put(COSName.getPDFName("Inner"), forms);
                    page.setResources(resources);
                    var content = new PDStream(pdf);
                    try (var out = content.createOutputStream(COSName.FLATE_DECODE)) {
                        out.write("/Inner Do\n".repeat(1000).getBytes(java.nio.charset.StandardCharsets.US_ASCII));
                    } catch (IOException e) {
                        throw new UncheckedIOException(e);
                    }
                    page.setContents(content);
                    pdf.addPage(page);
                },
                null,
                null);
    }

    private static PDFormXObject form(PDDocument pdf, String instructions, PDFormXObject inner) {
        var form = new PDFormXObject(pdf);
        form.setBBox(new PDRectangle(100, 100));
        if (inner != null) {
            var resources = new PDResources();
            resources.put(COSName.getPDFName("Inner"), inner);
            form.setResources(resources);
        }
        try (var out = form.getStream().createOutputStream(COSName.FLATE_DECODE)) {
            out.write(instructions.getBytes(java.nio.charset.StandardCharsets.US_ASCII));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return form;
    }

    private static PDStream spaces(PDDocument pdf, long bytes, COSBase filters) {
        var content = new PDStream(pdf);
        try (var out = content.getCOSObject().createOutputStream(filters)) {
            var spaces = new byte[1024 * 1024];
            java.util.Arrays.fill(spaces, (byte) ' ');
            for (var written = 0L; written < bytes; written += spaces.length) {
                out.write(spaces);
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return content;
    }

    private static void page(PDDocument pdf, String text) {
        var page = new PDPage();
        pdf.addPage(page);
        try (var content = new PDPageContentStream(pdf, page)) {
            if (text.isEmpty()) {
                var picture = new java.awt.image.BufferedImage(8, 8, java.awt.image.BufferedImage.TYPE_INT_RGB);
                content.drawImage(LosslessFactory.createFromImage(pdf, picture), 50, 600, 200, 200);
                return;
            }
            content.beginText();
            content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 12);
            content.newLineAtOffset(50, 750);
            content.showText(text);
            content.endText();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static byte[] write(
            java.util.function.Consumer<PDDocument> fill, String ownerPassword, String userPassword) {
        try (var pdf = new PDDocument();
                var bytes = new ByteArrayOutputStream()) {
            fill.accept(pdf);
            if (ownerPassword != null) {
                var policy = new StandardProtectionPolicy(ownerPassword, userPassword, new AccessPermission());
                policy.setEncryptionKeyLength(256);
                pdf.protect(policy);
            }
            pdf.save(bytes);
            return bytes.toByteArray();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
