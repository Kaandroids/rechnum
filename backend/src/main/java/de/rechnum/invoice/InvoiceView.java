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
     * How an invoice of alias {@code i} stands: by its reading, or, while it is not checked, as
     * {@code PositionAccounts.needAction} judges its accounts: an account of a position it has now with a doubt that
     * stops it (ADR 0062), or a position its finished or failed assignment left without an account (#491). Only
     * accounts that still belong to their positions count, as in its window ({@code current}).
     */
    static final String JUDGED = judged();

    // Any doubt but information stops, one no longer known too, as Doubts.stops has it. No percent sign: the lists
    // build their SQL with String.format. A method, as the views' conditions are built before the fields of their enum.
    private static String judged() {
        return """
            case when i.status = 'ACTION_NEEDED' or i.checked_at is null and (exists (
                select 1 from invoice_position_accounts a
                where a.tenant_id = i.tenant_id and a.invoice_id = i.id and a.current
                  and not a.doubts <@ array[%s]::text[]
                  and exists (select 1 from invoice_fields f
                              where f.tenant_id = a.tenant_id and f.invoice_id = a.invoice_id
                                and starts_with(f.field, 'positions[' || a.place || '].') and f.value is not null))
              or exists (
                select 1 from account_assignment_standing s
                where s.tenant_id = i.tenant_id and s.document_id = i.document_id and s.status in ('DONE', 'FAILED')
                  and exists (select 1 from invoice_fields f
                              where f.tenant_id = i.tenant_id and f.invoice_id = i.id
                                and starts_with(f.field, 'positions[') and f.value is not null
                                and not exists (
                                    select 1 from invoice_position_accounts a
                                    where a.tenant_id = i.tenant_id and a.invoice_id = i.id
                                      and a.place = substring(f.field from '^positions\\[([0-9]+)\\]')::integer
                                      and a.current and a.account is not null))))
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
