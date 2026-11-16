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
    -- The start of 1 January, German time, after the eighth year following the upload (ADR 0034).
    retention_ends_at timestamptz not null,
    state             text        not null,
    -- An exact copy of another document of the organization, flagged on upload (ADR 0031).
    duplicate_of      uuid,
    discarded_at      timestamptz,
    created_at        timestamptz not null default now(),
    updated_at        timestamptz not null default now(),
    version           bigint      not null default 0,
    constraint documents_tenant_id_unique unique (tenant_id, id),
    -- A duplicate always lies in the same organization.
    constraint documents_duplicate_of_fk foreign key (tenant_id, duplicate_of) references documents (tenant_id, id),
    constraint documents_size_check check (size_bytes > 0),
    constraint documents_sha256_check check (sha256 ~ '^[0-9a-f]{64}$'),
    constraint documents_state_check check (state in ('RECEIVED', 'NEEDS_ATTENTION', 'DISCARDED')),
    constraint documents_discarded_check check ((state = 'DISCARDED') = (discarded_at is not null)),
    constraint documents_retention_check check (retention_ends_at > uploaded_at)
);

-- The inbox, newest first, and the check for an exact copy on upload.
create index documents_tenant_uploaded on documents (tenant_id, uploaded_at desc);
create index documents_tenant_sha256 on documents (tenant_id, sha256);

alter table documents enable row level security;
alter table documents force row level security;

create policy documents_select on documents for select
    using (tenant_id = current_tenant_id());

create policy documents_insert on documents for insert
    with check (tenant_id = current_tenant_id());

create policy documents_update on documents for update
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id());

-- No delete yet: deleting from the trash comes with its own decision of who may (#263).
grant select, insert, update on documents to rechnum_app;
