-- A person's decision that a document the analysis stopped is an invoice all the same (#348, ADR 0048): taken for no
-- invoice, or for an invoice the organization has already. Kept for every later run of the document, which passes the
-- stop that was overruled then, and only that one: a document taken for an invoice is still compared with the others.
-- Goes with the document.
create table analysis_takeovers (
    tenant_id   uuid        not null references organizations (id),
    document_id uuid        not null,
    -- The stop overruled: NOT_AN_INVOICE (the gate) or REPEATS_INVOICE (the repeat step).
    stopped_as  text        not null,
    taken_by    uuid        not null,
    taken_at    timestamptz not null default now(),
    primary key (tenant_id, document_id, stopped_as),
    constraint analysis_takeovers_stopped_as_check check (stopped_as in ('NOT_AN_INVOICE', 'REPEATS_INVOICE')),
    constraint analysis_takeovers_document_fk foreign key (tenant_id, document_id)
        references documents (tenant_id, id) on delete cascade
);

alter table analysis_takeovers enable row level security;
alter table analysis_takeovers force row level security;

create policy analysis_takeovers_select on analysis_takeovers for select
    using (tenant_id = current_tenant_id());

create policy analysis_takeovers_insert on analysis_takeovers for insert
    with check (tenant_id = current_tenant_id());

-- A decision once taken stays: no update, and only its document's deletion removes it.
grant select, insert on analysis_takeovers to rechnum_app;
