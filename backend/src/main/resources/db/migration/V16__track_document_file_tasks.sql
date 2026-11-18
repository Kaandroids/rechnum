-- What is to be done with a document's file outside the transaction of its row (ADR 0030): a file
-- being uploaded, removed if its row is never committed; or the file of a row deleted from the trash,
-- deleted once it can be. A file is removed only on such a task, never because no row was found for
-- it: a row that is hidden or lost, by a fault or a restore, can never cost a document its original.
-- Ids only, read across organizations by the job that does the work: no organization's data, so no
-- tenant and no row-level security.
create table document_file_tasks (
    document_id     uuid        primary key,
    organization_id uuid        not null,
    kind            text        not null,
    created_at      timestamptz not null default now(),
    constraint document_file_tasks_kind_check check (kind in ('UPLOAD', 'DELETE'))
);

create index document_file_tasks_created on document_file_tasks (created_at);

grant select, insert, delete on document_file_tasks to rechnum_app;
-- Taking a task locks its row (select ... for update), which needs an update privilege; no column is changed.
grant update (created_at) on document_file_tasks to rechnum_app;
