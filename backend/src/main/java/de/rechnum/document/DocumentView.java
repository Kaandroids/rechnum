package de.rechnum.document;

/** The views of the inbox (ADR 0031). */
enum DocumentView {
    /** Every document not in the trash. */
    INBOX,
    /** Those of them something is in doubt about. */
    ATTENTION,
    /** Discarded documents, until they are deleted for good or the year after their discarding ends. */
    TRASH
}
