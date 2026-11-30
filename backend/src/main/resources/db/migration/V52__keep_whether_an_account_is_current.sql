-- Whether an account still belongs to its position as the invoice now has it: its position_hash is that of the
-- position's parts now. Kept where the values are written, as the hash is computed in Java, so the list of invoices
-- reads in SQL what an invoice's window computes (#491). An account for what a position said before is kept, as
-- nothing is deleted, but is no longer its account. Rows kept before this count as current until the invoice's next
-- change; rechnum is not deployed yet.
alter table invoice_position_accounts add column current boolean not null default true;

grant update (current) on invoice_position_accounts to rechnum_app;
