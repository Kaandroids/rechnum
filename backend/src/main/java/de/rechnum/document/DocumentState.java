package de.rechnum.document;

/** Where a document is in its work (ADR 0031); being in the trash is apart from it, so a restore returns it here. */
enum DocumentState {
    RECEIVED,
    /** Something about it is in doubt, so far whether it is an exact copy of another document. */
    NEEDS_ATTENTION
}
