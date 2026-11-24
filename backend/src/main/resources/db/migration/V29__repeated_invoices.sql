-- A document that is an invoice the organization has already asks for a person's action too (#343, ADR 0047).
alter table documents
    drop constraint documents_action_reason_check,
    add constraint documents_action_reason_check
        check (action_reason is null or action_reason in ('NOT_AN_INVOICE', 'SEVERAL_DOCUMENTS', 'REPEATS_INVOICE'));

-- The repeat step looks for invoices by sender, number and date: each such field of an organization by its value.
create index invoice_fields_by_value on invoice_fields (tenant_id, field, (upper(regexp_replace(value, '\s', '', 'g'))));
