package de.rechnum.invoice;

/** Where an invoice stands (ADR 0039), with the name people read. */
public enum InvoiceStatus {
    /** Nothing about it is doubtful, and a person is yet to check it: "Zu prüfen". */
    ANALYSED,
    /** A value is doubtful, or the average confidence is too low (ADR 0041): "Aktion nötig". */
    ACTION_NEEDED
}
