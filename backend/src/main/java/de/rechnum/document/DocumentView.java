package de.rechnum.document;

/** The views of the inbox (ADR 0031), each with the condition that picks its documents, for its list and its count. */
enum DocumentView {
    /** Every document not in the trash. */
    INBOX("discarded_at is null"),
    /** Those of them something is in doubt about. */
    ATTENTION("discarded_at is null and state = 'NEEDS_ATTENTION'"),
    /** Discarded documents, until they are deleted for good or the year after their discarding ends. */
    TRASH("discarded_at is not null");

    // Fixed SQL, never built from a request.
    final String condition;

    DocumentView(String condition) {
        this.condition = condition;
    }
}
