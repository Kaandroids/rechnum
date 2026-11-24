package de.rechnum.document;

/** Why the analysis stopped a document and a person has to act on it (ADR 0043), shown in the inbox. */
public enum DocumentActionReason {
    /** It is no invoice, such as a reminder or a newsletter. */
    NOT_AN_INVOICE,
    /** Its file holds several documents, which are to be uploaded one by one. */
    SEVERAL_DOCUMENTS,
    /** It is an invoice the organization has already: the same sender, number and date (#343). */
    REPEATS_INVOICE
}
