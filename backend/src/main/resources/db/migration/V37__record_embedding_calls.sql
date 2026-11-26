-- Every call to the embedding model (ADR 0054), as every call to the model is recorded (V21): what it was
-- for, which model, how many texts and what it took. A call is paid whether the step that made it ends or
-- not. The texts are not kept here: they are the document's content, kept with the step's output.
create table analysis_embedding_calls (
    id           uuid        primary key default uuidv7(),
    tenant_id    uuid        not null references organizations (id),
    run_id       uuid        not null,
    step         text        not null,
    task         text        not null,
    model        text        not null,
    location     text,
    texts        integer     not null,
    input_tokens integer,
    duration_ms  bigint      not null,
    -- Why the call gave nothing to use, if so.
    error        text,
    created_at   timestamptz not null default now(),
    constraint analysis_embedding_calls_run_fk foreign key (tenant_id, run_id)
        references analysis_runs (tenant_id, id) on delete cascade
);

create index analysis_embedding_calls_run on analysis_embedding_calls (tenant_id, run_id);

alter table analysis_embedding_calls enable row level security;
alter table analysis_embedding_calls force row level security;

create policy analysis_embedding_calls_select on analysis_embedding_calls for select
    using (tenant_id = current_tenant_id());

create policy analysis_embedding_calls_insert on analysis_embedding_calls for insert
    with check (tenant_id = current_tenant_id());

-- Written once and never changed; only its document's deletion removes it.
grant select, insert on analysis_embedding_calls to rechnum_app;
