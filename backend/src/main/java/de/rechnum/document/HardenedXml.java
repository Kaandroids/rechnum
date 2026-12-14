package de.rechnum.document;

import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Optional;
import javax.xml.namespace.QName;
import javax.xml.stream.XMLInputFactory;
import javax.xml.stream.XMLStreamConstants;
import javax.xml.stream.XMLStreamException;

/**
 * Reads XML from files people upload, which are untrusted (ADR 0069): every XML rechnum reads passes here first, before
 * any library sees it. A document type declaration is refused, as no e-invoice has one and it is what entity expansion
 * and external fetches come through; nothing external is fetched, and how much is read is bounded.
 */
final class HardenedXml {

    /**
     * How far into a file its first element may stand. An e-invoice begins with it after a short prolog; whatever comes
     * later than this is no e-invoice, however much of it there is.
     */
    static final int FIRST_ELEMENT_WITHIN = 64 * 1024;

    private static final XMLInputFactory INPUTS = inputs();

    private HardenedXml() {}

    /**
     * The name of the file's first element, read no further than that and at most {@value FIRST_ELEMENT_WITHIN} bytes
     * in; empty for what is not XML, has a document type declaration or has no element that early.
     */
    static Optional<QName> firstElement(InputStream content) {
        try {
            var reader = INPUTS.createXMLStreamReader(new Bounded(content, FIRST_ELEMENT_WITHIN));
            try {
                while (reader.hasNext()) {
                    switch (reader.next()) {
                        case XMLStreamConstants.DTD -> {
                            return Optional.empty();
                        }
                        case XMLStreamConstants.START_ELEMENT -> {
                            return Optional.of(reader.getName());
                        }
                        default -> {
                            // The prolog: the declaration, comments, processing instructions, white space.
                        }
                    }
                }
                return Optional.empty();
            } finally {
                reader.close();
            }
        } catch (XMLStreamException e) {
            // Not XML, or cut off at the bound: either way no e-invoice, which is all the caller asks.
            return Optional.empty();
        }
    }

    private static XMLInputFactory inputs() {
        var factory = XMLInputFactory.newDefaultFactory();
        factory.setProperty(XMLInputFactory.SUPPORT_DTD, false);
        factory.setProperty(XMLInputFactory.IS_SUPPORTING_EXTERNAL_ENTITIES, false);
        factory.setProperty(XMLInputFactory.IS_REPLACING_ENTITY_REFERENCES, false);
        factory.setXMLResolver((publicId, systemId, baseUri, namespace) -> {
            throw new XMLStreamException("Nothing external is fetched: " + systemId);
        });
        return factory;
    }

    /** Ends the input after so many bytes, so a parser never reads more of a file than it is allowed to. */
    private static final class Bounded extends FilterInputStream {

        private long left;

        Bounded(InputStream in, long limit) {
            super(in);
            this.left = limit;
        }

        @Override
        public int read() throws IOException {
            if (left <= 0) {
                return -1;
            }
            int read = super.read();
            if (read >= 0) {
                left--;
            }
            return read;
        }

        @Override
        public int read(byte[] buffer, int offset, int length) throws IOException {
            if (left <= 0) {
                return -1;
            }
            int read = super.read(buffer, offset, (int) Math.min(length, left));
            if (read > 0) {
                left -= read;
            }
            return read;
        }

        @Override
        public void close() {
            // The caller owns the stream and goes on reading it after a reset.
        }
    }
}
