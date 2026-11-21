-- Every call to the model (ADR 0038, 0039): what was asked in which version, what it took and what came
-- back. A call is paid whether its answer is used or not, so it is recorded even when the step that made
-- it fails; a step's output alone would not show it. The answer is the document's content read back:
-- it is the organization's, behind row-level security, and goes with the document when that is deleted.
create table analysis_model_calls (
    id              uuid        primary key default uuidv7(),
    tenant_id       uuid        not null references organizations (id),
    run_id          uuid        not null,
    step            text        not null,
    prompt          text        not null,
    prompt_version  integer     not null,
    schema_version  integer     not null,
    model           text        not null,
    model_version   text,
    location        text,
    finish_reason   text,
    input_tokens    integer,
    output_tokens   integer,
    thinking_tokens integer,
    duration_ms     bigint      not null,
    -- As the model gave it, before anything reads it.
    answer          text,
    -- Why the call gave nothing to use, if so.
    error           text,
    created_at      timestamptz not null default now(),
    constraint analysis_model_calls_run_fk foreign key (tenant_id, run_id)
        references analysis_runs (tenant_id, id) on delete cascade
);

create index analysis_model_calls_run on analysis_model_calls (tenant_id, run_id);

alter table analysis_model_calls enable row level security;
alter table analysis_model_calls force row level security;

create policy analysis_model_calls_select on analysis_model_calls for select
    using (tenant_id = current_tenant_id());

create policy analysis_model_calls_insert on analysis_model_calls for insert
    with check (tenant_id = current_tenant_id());

-- Written once and never changed; only its document's deletion removes it.
grant select, insert on analysis_model_calls to rechnum_app;
