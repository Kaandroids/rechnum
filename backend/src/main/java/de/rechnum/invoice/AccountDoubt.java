package de.rechnum.invoice;

/**
 * Why a position's account or its booking key is doubtful (ADR 0053), named as {@link Doubts} places it: stored and
 * shown by its name.
 */
public enum AccountDoubt {
    /** The assignment found no account for the position. */
    NO_ACCOUNT,
    /** The account is none of the candidates the assignment offered. */
    OUTSIDE_CANDIDATES,
    /** The organization does not use the account. */
    NOT_IN_CHART,
    /** The model is less sure of the account than the organization's minimum. */
    LOW_CONFIDENCE,
    /** An automatic account claims input tax on an invoice that has none to claim. */
    KEY_AUTOMATIC_WITHOUT_INPUT_TAX,
    /** No rule tells the key, such as for a rate without one. */
    KEY_NOT_DERIVED,
    /** The invoice's tax case is unclear. */
    KEY_TAX_CASE_UNCLEAR,
    /** A reverse charge of a kind no rule can tell, keyed with the general key. */
    KEY_REVERSE_CHARGE_KIND,
    /** The German rate the recipient owes is assumed, as the invoice prints none. */
    KEY_RATE_ASSUMED,
    /**
     * The organization is a small business (§ 19 UStG), which deducts no input tax: an automatic account or a key would
     * claim some, or the key of a reverse charge or an acquisition, whose tax it owes all the same, is left to a
     * person.
     */
    KEY_SMALL_BUSINESS,
    /** A key a person gave does not fit the invoice as it stands. */
    KEY_DOES_NOT_FIT
}
