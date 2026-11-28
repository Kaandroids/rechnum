package de.rechnum.invoice;

/** The views of the invoices, each with the condition that picks its invoices, for its list and its count. */
enum InvoiceView {
    /** Every invoice whose document is not in the trash. */
    ALL("true"),
    /**
     * Those of them that need a person's action (ADR 0041), also for a position's account to correct (ADR 0053); a
     * checked one no longer does (ADR 0046).
     */
    ACTION_NEEDED("(" + InvoiceView.JUDGED + ") = 'ACTION_NEEDED' and i.checked_at is null");

    /**
     * How an invoice of alias {@code i} stands: by its reading, or a position's doubtful account. An account kept for a
     * position a person changed since still counts here until the assignment chose anew, which it starts at once.
     */
    static final String JUDGED = """
            case when i.status = 'ACTION_NEEDED' or exists (
                select 1 from invoice_position_accounts a
                where a.tenant_id = i.tenant_id and a.invoice_id = i.id and cardinality(a.doubts) > 0)
            then 'ACTION_NEEDED' else i.status end""";

    // Fixed SQL, never built from a request.
    final String condition;

    InvoiceView(String condition) {
        this.condition = condition;
    }
}
