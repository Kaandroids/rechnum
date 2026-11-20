package de.rechnum.analysis;

/**
 * Thrown by a step for a document that trying again will not make readable (ADR 0040). The run fails for good: no
 * further attempt is made and no retry is offered, and the document says why.
 */
class CannotBeAnalysed extends RuntimeException {

    private final Reason reason;

    // The message is the reason only: what the reader said about the file may quote it.
    CannotBeAnalysed(Reason reason) {
        super(reason.name());
        this.reason = reason;
    }

    Reason reason() {
        return reason;
    }

    enum Reason {
        /** The file asks for a password; none is ever asked for or stored. */
        ENCRYPTED,
        /** The file does not open as a PDF, or a page of it cannot be read. */
        BROKEN,
        /** More pages than the analysis reads. */
        TOO_MANY_PAGES,
        /** The file unpacks to more than the analysis reads. */
        TOO_LARGE
    }
}
