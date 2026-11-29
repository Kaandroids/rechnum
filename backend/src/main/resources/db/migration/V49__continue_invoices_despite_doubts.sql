-- A person's continuation of an invoice despite its reading's doubts (ADR 0061): who continued it, when, their note and
-- the doubts they confirmed, each as {"field": ..., "doubt": ..., "value": ...} with the value it was confirmed for
-- (null where the doubt is about no single value). A doubt counts as confirmed while the invoice's value is still that
-- one, by any continuation of the invoice. A history, as the changes of values are: a later continuation, of a doubt a
-- correction brought, comes beside the earlier one. The note may name people: it stays here, and so goes with the
-- document (GDPR Art. 17); the audit log keeps its hash only (ADR 0042).
create table invoice_continuations (
    id           uuid        primary key default uuidv7(),
    tenant_id    uuid        not null,
    invoice_id   uuid        not null,
    continued_by uuid        not null,
    continued_at timestamptz not null default now(),
    note         text,
    doubts       jsonb       not null,
    constraint invoice_continuations_invoice_fk foreign key (tenant_id, invoice_id)
        references invoices (tenant_id, id) on delete cascade,
    constraint invoice_continuations_note_check check (char_length(note) between 1 and 500),
    constraint invoice_continuations_doubts_check check (jsonb_typeof(doubts) = 'array' and jsonb_array_length(doubts) > 0)
);

create index invoice_continuations_invoice_idx on invoice_continuations (invoice_id, continued_at desc);

alter table invoice_continuations enable row level security;
alter table invoice_continuations force row level security;

create policy invoice_continuations_select on invoice_continuations for select
    using (tenant_id = current_tenant_id());

create policy invoice_continuations_insert on invoice_continuations for insert
    with check (tenant_id = current_tenant_id());

-- A history: written once, never changed; only its invoice's deletion removes it.
grant select, insert on invoice_continuations to rechnum_app;

-- The reading's doubts that make the invoice need action and that no continuation confirmed, each as {"field": ...,
-- "doubt": ...}: what a continuation now would confirm. Written with the status by every judgement of the invoice.
alter table invoices add column open_doubts jsonb not null default '[]';

grant update (open_doubts) on invoices to rechnum_app;

-- An invoice judged before this column has no open doubts written yet. Those its values carry stand in until it is
-- judged again: a continuation judges it afresh and confirms what that finds.
alter table invoices no force row level security;
alter table invoice_fields no force row level security;

update invoices i
   set open_doubts = coalesce((
           select jsonb_agg(jsonb_build_object('field', f.field, 'doubt', d) order by f.field, d)
             from invoice_fields f, unnest(f.doubts) d
            where f.invoice_id = i.id),
           '[]')
 where i.status = 'ACTION_NEEDED'
   and i.checked_at is null;

alter table invoice_fields force row level security;
alter table invoices force row level security;
