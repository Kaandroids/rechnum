package de.rechnum.analysis;

import org.jspecify.annotations.Nullable;

/**
 * Thrown by a step for a document that trying again will not make readable (ADR 0040). The run fails for good: no
 * further attempt is made and no retry is offered, and the document says why.
 */
class CannotBeAnalysed extends RuntimeException {

    private final Reason reason;

    CannotBeAnalysed(Reason reason) {
        this(reason, null);
    }

    /**
     * @param cause what the reader said, kept with the step to tell a damaged file from a fault of the reader; never
     *     logged, since it may quote the file
     */
    CannotBeAnalysed(Reason reason, @Nullable Throwable cause) {
        super(reason.name(), cause);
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
        /** More pages than a document may have. */
        TOO_MANY_PAGES,
        /** The file unpacks to more, or takes more to read, than the analysis allows. */
        TOO_LARGE,
        /** Reading the file stopped the worker on every attempt. */
        STOPS_THE_WORKER
    }
}
