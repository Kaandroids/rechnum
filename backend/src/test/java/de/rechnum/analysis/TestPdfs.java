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
import org.apache.pdfbox.pdmodel.common.PDStream;
import org.apache.pdfbox.pdmodel.encryption.AccessPermission;
import org.apache.pdfbox.pdmodel.encryption.StandardProtectionPolicy;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.graphics.image.LosslessFactory;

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
                    var page = new PDPage();
                    page.setContents(content);
                    pdf.addPage(page);
                },
                null,
                null);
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
