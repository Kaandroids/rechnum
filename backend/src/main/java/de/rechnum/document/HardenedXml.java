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

    /** A file's first element, and whether the file declares itself XML before it ({@code <?xml …?>}). */
    record FirstElement(QName name, boolean declared) {}

    /**
     * The file's first element, read no further than that and at most {@value FIRST_ELEMENT_WITHIN} bytes in; empty for
     * what is not XML, has a document type declaration or has no element that early.
     */
    static Optional<FirstElement> firstElement(InputStream content) {
        try {
            var reader = INPUTS.createXMLStreamReader(new Bounded(content, FIRST_ELEMENT_WITHIN));
            try {
                boolean declared = reader.getVersion() != null;
                while (reader.hasNext()) {
                    switch (reader.next()) {
                        case XMLStreamConstants.DTD -> {
                            return Optional.empty();
                        }
                        case XMLStreamConstants.START_ELEMENT -> {
                            return Optional.of(new FirstElement(reader.getName(), declared));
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
        } catch (XMLStreamException | RuntimeException e) {
            // Not XML, cut off at the bound, or bytes the JDK's parser fails on unchecked: either way no e-invoice,
            // which is all the caller asks, and a 415 rather than an error of the server.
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

    /**
     * Ends the input after so many bytes, so a parser never reads more of a file than it is allowed to. It neither
     * marks nor skips on the caller's stream, whose own mark brings the file back to its start.
     */
    static final class Bounded extends FilterInputStream {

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
        public long skip(long count) throws IOException {
            long skipped = super.skip(Math.min(count, left));
            left -= skipped;
            return skipped;
        }

        @Override
        public int available() throws IOException {
            return (int) Math.min(super.available(), left);
        }

        @Override
        public boolean markSupported() {
            return false;
        }

        @Override
        public synchronized void mark(int limit) {
            // Not passed on: it would move the caller's mark.
        }

        @Override
        public synchronized void reset() throws IOException {
            throw new IOException("Marking is not supported");
        }

        @Override
        public void close() {
            // The caller owns the stream and goes on reading it after a reset.
        }
    }
}
