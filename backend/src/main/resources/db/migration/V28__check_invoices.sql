-- A person's check of an invoice (ADR 0046): who checked it and when, or nothing. While it is set, the invoice is
-- read-only and its document can neither be put in the trash nor deleted; taking the check back clears it.
alter table invoices
    add column checked_at timestamptz,
    add column checked_by uuid,
    add constraint invoices_checked_check check ((checked_at is null) = (checked_by is null));

grant update (checked_at, checked_by) on invoices to rechnum_app;

-- What the invoice module publishes for the document module (ADR 0044, ADR 0046): the document of each invoice and
-- whether it is checked, so a document whose invoice is checked is not discarded or deleted. With the rights of the
-- one who reads it, so row-level security of invoices applies.
create view invoice_standing with (security_invoker = true) as
    select tenant_id, document_id, checked_at is not null as checked
    from invoices;

grant select on invoice_standing to rechnum_app;
