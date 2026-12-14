package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.Optional;
import javax.xml.namespace.QName;
import org.junit.jupiter.api.Test;

class HardenedXmlTest {

    private static final String UBL_INVOICE = "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2";
    private static final String CII = "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100";

    @Test
    void readsTheFirstElementOfAnEInvoiceInEitherSyntax() {
        assertThat(firstElement(sample("xrechnung-ubl.xml"))).contains(new QName(UBL_INVOICE, "Invoice"));
        assertThat(firstElement(sample("xrechnung-cii.xml"))).contains(new QName(CII, "CrossIndustryInvoice"));
    }

    @Test
    void readsPastAPrologWithCommentsAndAByteOrderMark() {
        var xml = "﻿<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!-- exported 2026-12-14 -->\n<?pi data?>\n"
                + "<Invoice xmlns=\"" + UBL_INVOICE + "\"/>";

        assertThat(firstElement(xml)).contains(new QName(UBL_INVOICE, "Invoice"));
    }

    @Test
    void aDocumentTypeDeclarationIsRefusedSoNoEntityIsExpanded() {
        // A billion laughs: ten levels of ten references, a gigabyte once expanded.
        var laughs = new StringBuilder("<?xml version=\"1.0\"?>\n<!DOCTYPE Invoice [\n<!ENTITY l0 \"ha\">\n");
        for (var i = 1; i <= 10; i++) {
            laughs.append("<!ENTITY l")
                    .append(i)
                    .append(" \"")
                    .append(("&l" + (i - 1) + ";").repeat(10))
                    .append("\">\n");
        }
        laughs.append("]>\n<Invoice xmlns=\"" + UBL_INVOICE + "\">&l10;</Invoice>");

        assertThat(firstElement(laughs.toString())).isEmpty();
    }

    @Test
    void anExternalEntityIsNeverFetched() {
        var xml = "<?xml version=\"1.0\"?>\n<!DOCTYPE Invoice SYSTEM \"http://127.0.0.1:1/invoice.dtd\" [\n"
                + "<!ENTITY secret SYSTEM \"file:///etc/passwd\">\n]>\n"
                + "<Invoice xmlns=\"" + UBL_INVOICE + "\">&secret;</Invoice>";

        assertThat(firstElement(xml)).isEmpty();
    }

    @Test
    void readsNoFurtherThanTheFirstElementNorPastItsBound() {
        var xml = "<Invoice xmlns=\"" + UBL_INVOICE + "\">" + "<cbc:Note>x</cbc:Note>".repeat(1_000_000);
        var read = new Counting(new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)));

        assertThat(HardenedXml.firstElement(read).map(HardenedXml.FirstElement::name))
                .contains(new QName(UBL_INVOICE, "Invoice"));
        // A parser's buffer at most, far short of the bound: it stops at the first element.
        assertThat(read.count).isLessThan(16 * 1024);
    }

    @Test
    void saysWhetherTheFileDeclaresItselfXml() {
        var declared = HardenedXml.firstElement(
                new ByteArrayInputStream("<?xml version=\"1.0\"?><Order/>".getBytes(StandardCharsets.UTF_8)));
        var undeclared = HardenedXml.firstElement(
                new ByteArrayInputStream("<html><body>Rechnung</body></html>".getBytes(StandardCharsets.UTF_8)));

        assertThat(declared)
                .get()
                .extracting(HardenedXml.FirstElement::declared)
                .isEqualTo(true);
        assertThat(undeclared)
                .get()
                .extracting(HardenedXml.FirstElement::declared)
                .isEqualTo(false);
    }

    @Test
    void theBoundNeitherMarksNorSkipsPastItOnTheCallersStream() throws IOException {
        var caller = new java.io.BufferedInputStream(new ByteArrayInputStream("0123456789".getBytes()));
        caller.mark(10);
        var bounded = new HardenedXml.Bounded(caller, 4);

        bounded.mark(1);
        assertThat(bounded.markSupported()).isFalse();
        assertThat(bounded.skip(8)).isEqualTo(4);
        assertThat(bounded.read()).isEqualTo(-1);
        caller.reset();
        assertThat(new String(caller.readAllBytes())).isEqualTo("0123456789");
    }

    @Test
    void aFirstElementPastTheBoundIsNone() {
        var xml = "<?xml version=\"1.0\"?><!--" + " ".repeat(HardenedXml.FIRST_ELEMENT_WITHIN) + "-->"
                + "<Invoice xmlns=\"" + UBL_INVOICE + "\"/>";

        assertThat(firstElement(xml)).isEmpty();
    }

    @Test
    void whatIsNotXmlHasNoFirstElement() {
        assertThat(firstElement("")).isEmpty();
        assertThat(firstElement("%PDF-1.7")).isEmpty();
        assertThat(firstElement("Rechnung RE-4711, 119,00 €")).isEmpty();
    }

    private static Optional<QName> firstElement(String xml) {
        return HardenedXml.firstElement(new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)))
                .map(HardenedXml.FirstElement::name);
    }

    static String sample(String name) {
        try (var in = HardenedXmlTest.class.getResourceAsStream("/analysis/einvoice/" + name)) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static final class Counting extends FilterInputStream {

        private long count;

        Counting(InputStream in) {
            super(in);
        }

        @Override
        public int read() throws IOException {
            int read = super.read();
            if (read >= 0) {
                count++;
            }
            return read;
        }

        @Override
        public int read(byte[] buffer, int offset, int length) throws IOException {
            int read = super.read(buffer, offset, length);
            if (read > 0) {
                count += read;
            }
            return read;
        }
    }
}
