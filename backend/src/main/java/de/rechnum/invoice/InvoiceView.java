package de.rechnum.invoice;

import java.util.stream.Collectors;

/** The views of the invoices, each with the condition that picks its invoices, for its list and its count. */
enum InvoiceView {
    /** Every invoice whose document is not in the trash. */
    ALL("true"),
    /**
     * Those of them that need a person's action (ADR 0041), also for a position's account to correct (ADR 0053); a
     * checked one no longer does (ADR 0046).
     */
    ACTION_NEEDED("(" + judged() + ") = 'ACTION_NEEDED' and i.checked_at is null");

    /**
     * How an invoice of alias {@code i} stands: by its reading, or an account of a position it still has with a doubt
     * that stops it (ADR 0062). An account kept for a position a person changed since still counts here until the
     * assignment chose anew, which it starts at once; one the assignment left out, as when it failed, does not (#491).
     */
    static final String JUDGED = judged();

    // Any doubt but information stops, one no longer known too, as Doubts.stops has it. No percent sign: the lists
    // build their SQL with String.format. A method, as the views' conditions are built before the fields of their enum.
    private static String judged() {
        return """
            case when i.status = 'ACTION_NEEDED' or exists (
                select 1 from invoice_position_accounts a
                where a.tenant_id = i.tenant_id and a.invoice_id = i.id and not a.doubts <@ array[%s]::text[]
                  and exists (select 1 from invoice_fields f
                              where f.tenant_id = a.tenant_id and f.invoice_id = a.invoice_id
                                and starts_with(f.field, 'positions[' || a.place || '].') and f.value is not null))
            then 'ACTION_NEEDED' else i.status end""".formatted(Doubts.INFORMING.stream()
                .sorted()
                .map(doubt -> "'" + doubt + "'")
                .collect(Collectors.joining(", ")));
    }

    // Fixed SQL, never built from a request.
    final String condition;

    InvoiceView(String condition) {
        this.condition = condition;
    }
}
