-- The analysis of documents (ADR 0039): a run of ordered steps per document. Each step records what
-- it gave, so a run can be followed afterwards and goes on where it stopped.
create table analysis_runs (
    id          uuid        primary key default uuidv7(),
    tenant_id   uuid        not null references organizations (id),
    document_id uuid        not null,
    status      text        not null default 'QUEUED',
    created_at  timestamptz not null default now(),
    started_at  timestamptz,
    finished_at timestamptz,
    constraint analysis_runs_tenant_id_unique unique (tenant_id, id),
    -- A document deleted for good takes its runs with it (ADR 0039).
    constraint analysis_runs_document_fk foreign key (tenant_id, document_id)
        references documents (tenant_id, id) on delete cascade,
    constraint analysis_runs_status_check check (status in ('QUEUED', 'RUNNING', 'DONE', 'FAILED'))
);

-- Only one run of a document is active at a time.
create unique index analysis_runs_one_active on analysis_runs (document_id) where status in ('QUEUED', 'RUNNING');
create index analysis_runs_tenant_document on analysis_runs (tenant_id, document_id);

alter table analysis_runs enable row level security;
alter table analysis_runs force row level security;

create policy analysis_runs_select on analysis_runs for select
    using (tenant_id = current_tenant_id());

create policy analysis_runs_insert on analysis_runs for insert
    with check (tenant_id = current_tenant_id());

create policy analysis_runs_update on analysis_runs for update
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id());

-- Runs end by their status, never by being deleted; only their document's deletion removes them.
grant select, insert on analysis_runs to rechnum_app;
grant update (status, started_at, finished_at) on analysis_runs to rechnum_app;

-- A step of a run, once per run and step. Its version is the one of the code that ran it.
create table analysis_steps (
    id           uuid        primary key default uuidv7(),
    tenant_id    uuid        not null,
    run_id       uuid        not null,
    step         text        not null,
    step_version integer     not null,
    status       text        not null,
    -- Counted before the step starts, so a step that takes the worker down is not tried forever (ADR 0040).
    attempt      integer     not null,
    started_at   timestamptz not null,
    finished_at  timestamptz,
    -- What the step gave, read by the steps after it.
    output       jsonb,
    -- Why the last attempt failed. The organization's own data, like the output: never logged.
    error        text,
    constraint analysis_steps_run_fk foreign key (tenant_id, run_id)
        references analysis_runs (tenant_id, id) on delete cascade,
    constraint analysis_steps_once unique (run_id, step),
    constraint analysis_steps_status_check check (status in ('RUNNING', 'DONE', 'FAILED')),
    constraint analysis_steps_attempt_check check (attempt >= 1)
);

alter table analysis_steps enable row level security;
alter table analysis_steps force row level security;

create policy analysis_steps_select on analysis_steps for select
    using (tenant_id = current_tenant_id());

create policy analysis_steps_insert on analysis_steps for insert
    with check (tenant_id = current_tenant_id());

create policy analysis_steps_update on analysis_steps for update
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id());

grant select, insert on analysis_steps to rechnum_app;
grant update (step_version, status, attempt, started_at, finished_at, output, error) on analysis_steps to rechnum_app;

-- The runs waiting for the worker. Ids only, read across organizations by the worker: no
-- organization's data, so no tenant and no row-level security, as the file tasks (ADR 0035).
create table analysis_queue (
    run_id          uuid        primary key references analysis_runs (id) on delete cascade,
    organization_id uuid        not null,
    -- From when a worker may take the run: now, after a pause following a failure, or once the hold of
    -- a worker that stopped has run out.
    available_at    timestamptz not null default now(),
    -- The worker that took the run last. One whose hold ran out finds another here and drops what it
    -- was about to write.
    claimed_by      uuid
);

create index analysis_queue_available on analysis_queue (available_at);

grant select, insert, delete on analysis_queue to rechnum_app;
grant update (available_at, claimed_by) on analysis_queue to rechnum_app;
