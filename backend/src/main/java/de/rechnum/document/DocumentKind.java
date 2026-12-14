package de.rechnum.document;

/**
 * What kind of file a document is, found from its content when it is taken in, never from the name or type the browser
 * declares (ADR 0031, ADR 0069).
 */
public enum DocumentKind {
    /** A PDF, which the analysis reads with the model, or from the e-invoice attached to it. */
    PDF("application/pdf", ".pdf"),
    /** An e-invoice as an XML file of its own, in UBL or CII. */
    XML("application/xml", ".xml");

    private final String mediaType;
    private final String extension;

    DocumentKind(String mediaType, String extension) {
        this.mediaType = mediaType;
        this.extension = extension;
    }

    /** The type the original is stored and downloaded as. */
    String mediaType() {
        return mediaType;
    }

    /** The ending a saved file's name gets, so the computer opens it as what it is. */
    String extension() {
        return extension;
    }
}
