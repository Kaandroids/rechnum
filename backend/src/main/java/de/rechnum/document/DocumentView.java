package de.rechnum.document;

/** The views of the inbox (ADR 0031), each with the condition that picks its documents, for its list and its count. */
enum DocumentView {
    /** Every document not in the trash. */
    INBOX("discarded_at is null"),
    /** Those of them a person has to act on: in doubt as a copy, or stopped by the analysis (ADR 0043). */
    ATTENTION("discarded_at is null and (state = 'NEEDS_ATTENTION' or action_reason is not null)"),
    /** Discarded documents, until they are deleted for good or the year after their discarding ends. */
    TRASH("discarded_at is not null");

    // Fixed SQL, never built from a request.
    final String condition;

    DocumentView(String condition) {
        this.condition = condition;
    }
}
