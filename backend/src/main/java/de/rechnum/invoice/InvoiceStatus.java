package de.rechnum.invoice;

/** Where an invoice stands (ADR 0039), with the name people read. */
public enum InvoiceStatus {
    /** Nothing about it is doubtful: "Analysiert". */
    ANALYSED,
    /** A value is doubtful, or the average confidence is too low (ADR 0041): "Aktion nötig". */
    ACTION_NEEDED
}
