package de.rechnum.invoice;

/** The views of the invoices, each with the condition that picks its invoices, for its list and its count. */
enum InvoiceView {
    /** Every invoice whose document is not in the trash. */
    ALL("true"),
    /** Those of them that need a person's action (ADR 0041); a checked one no longer does (ADR 0046). */
    ACTION_NEEDED("i.status = 'ACTION_NEEDED' and i.checked_at is null");

    // Fixed SQL, never built from a request.
    final String condition;

    InvoiceView(String condition) {
        this.condition = condition;
    }
}
