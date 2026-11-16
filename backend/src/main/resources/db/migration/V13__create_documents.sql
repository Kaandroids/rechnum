-- Documents taken in by upload (ADR 0030, ADR 0031, ADR 0034). The file itself is in Cloud Storage
-- under documents/<tenant_id>/<id>; the row holds what is known about it.
create table documents (
    id                uuid        primary key default uuidv7(),
    tenant_id         uuid        not null references organizations (id),
    -- As received; shown to people, never used to name the stored file.
    file_name         text        not null,
    size_bytes        bigint      not null,
    -- Of the bytes stored, recorded in the audit entry of the upload too (ADR 0016).
    sha256            text        not null,
    -- Kept when the uploader's account is deleted: the document stays the organization's (GoBD).
    uploaded_by       uuid        references users (id) on delete set null,
    uploaded_at       timestamptz not null,
    retention_ends_at timestamptz not null,
    -- Where the document is in its work; later milestones add checked, released and exported.
    state             text        not null,
    -- An exact copy of another document of the organization, flagged on upload (ADR 0031).
    duplicate_of      uuid,
    -- In the trash since then; apart from the state, so restoring returns the document to where it was.
    discarded_at      timestamptz,
    created_at        timestamptz not null default now(),
    updated_at        timestamptz not null default now(),
    version           bigint      not null default 0,
    constraint documents_tenant_id_unique unique (tenant_id, id),
    -- A duplicate always lies in the same organization; deleting the original leaves the copy without it.
    constraint documents_duplicate_of_fk foreign key (tenant_id, duplicate_of)
        references documents (tenant_id, id) on delete set null (duplicate_of),
    constraint documents_file_name_length check (char_length(file_name) between 1 and 255),
    constraint documents_size_check check (size_bytes > 0),
    constraint documents_sha256_check check (sha256 ~ '^[0-9a-f]{64}$'),
    constraint documents_state_check check (state in ('RECEIVED', 'NEEDS_ATTENTION')),
    -- Never earlier than the period ADR 0034 sets: the start of 1 January, German time, after the eighth
    -- year following the year of upload in Germany (§ 147 AO). Later is allowed, should a period have to
    -- run longer (§ 147 Abs. 3 Satz 5 AO).
    constraint documents_retention_check check (retention_ends_at >=
        (date_trunc('year', uploaded_at at time zone 'Europe/Berlin') + interval '9 years') at time zone 'Europe/Berlin')
);

-- The inbox, newest first; the check for an exact copy on upload, which ignores the trash (ADR 0031);
-- and the copies of a document when it is deleted.
create index documents_tenant_uploaded on documents (tenant_id, uploaded_at desc);
create index documents_tenant_sha256 on documents (tenant_id, sha256) where discarded_at is null;
create index documents_tenant_duplicate_of on documents (tenant_id, duplicate_of) where duplicate_of is not null;

alter table documents enable row level security;
alter table documents force row level security;

create policy documents_select on documents for select
    using (tenant_id = current_tenant_id());

create policy documents_insert on documents for insert
    with check (tenant_id = current_tenant_id());

create policy documents_update on documents for update
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id());

-- What is recorded at receipt (name, size, hash, uploader, time, retention) is never changed afterwards
-- (ADR 0016): only the work on a document may be. Deleting comes with the deletion from the trash (#263).
grant select, insert on documents to rechnum_app;
grant update (state, duplicate_of, discarded_at, updated_at, version) on documents to rechnum_app;
