package de.rechnum.invoice;

/** Why a person changed a value (ADR 0045), as the product owner chose the common reasons on the design canvas. */
enum ChangeReason {
    /** Falsch erkannt. */
    WRONGLY_READ,
    /** Unvollständig erkannt. */
    INCOMPLETELY_READ,
    /** Mit dem Rechnungssteller geklärt. */
    CLARIFIED_WITH_SENDER,
    /** Eigene Eingabe korrigiert. */
    OWN_ENTRY_CORRECTED,
    /** Anderer Grund: in the person's own words. */
    OTHER
}
