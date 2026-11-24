-- A person's change to a value the analysis read (ADR 0045): what it said before and after, who changed it, when and
-- why. A field's latest change is its correction, which every later judgement of the invoice applies. The content goes
-- with the invoice and so with its document (GDPR Art. 17, ADR 0042); the audit entry of the change keeps a hash only.
create table invoice_value_changes (
    id          uuid        primary key default uuidv7(),
    tenant_id   uuid        not null,
    invoice_id  uuid        not null,
    -- Named as call A names it, with its group: identity.invoiceNumber, sender.vatId.
    field       text        not null,
    -- The text before and after, as printed or typed; null where the value was, or is now, not on the document.
    before_text text,
    after_text  text,
    -- WRONGLY_READ, INCOMPLETELY_READ, CLARIFIED_WITH_SENDER, OWN_ENTRY_CORRECTED or OTHER; null without a reason.
    reason      text,
    -- The person's own words for OTHER. They may name people, so they stay here and go with the document.
    reason_text text,
    changed_by  uuid        not null,
    changed_at  timestamptz not null default now(),
    constraint invoice_value_changes_invoice_fk foreign key (tenant_id, invoice_id)
        references invoices (tenant_id, id) on delete cascade,
    constraint invoice_value_changes_reason_check check (
        reason in ('WRONGLY_READ', 'INCOMPLETELY_READ', 'CLARIFIED_WITH_SENDER', 'OWN_ENTRY_CORRECTED', 'OTHER')),
    constraint invoice_value_changes_reason_text_check check (
        (reason = 'OTHER' and length(reason_text) between 1 and 200)
        or (reason is distinct from 'OTHER' and reason_text is null)),
    constraint invoice_value_changes_after_text_check check (length(after_text) between 1 and 500)
);

create index invoice_value_changes_invoice_idx on invoice_value_changes (invoice_id, field, changed_at desc);

alter table invoice_value_changes enable row level security;
alter table invoice_value_changes force row level security;

create policy invoice_value_changes_select on invoice_value_changes for select
    using (tenant_id = current_tenant_id());

create policy invoice_value_changes_insert on invoice_value_changes for insert
    with check (tenant_id = current_tenant_id());

-- A history: written once, never changed; only its invoice's deletion removes it.
grant select, insert on invoice_value_changes to rechnum_app;
