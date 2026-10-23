-- Invitations to join an organization by email (#114). Only a SHA-256 hash of the token is stored,
-- like for registration links (ADR 0008).
create table invitations (
    id          uuid        primary key default uuidv7(),
    tenant_id   uuid        not null references organizations (id),
    email       text        not null,
    role        text        not null,
    invited_by  uuid        not null references users (id) on delete cascade,
    token_hash  text        not null,
    expires_at  timestamptz not null,
    accepted_at timestamptz,
    declined_at timestamptz,
    revoked_at  timestamptz,
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now(),
    version     bigint      not null default 0,
    constraint invitations_hash_unique unique (token_hash),
    constraint invitations_email_lowercase check (email = lower(email)),
    constraint invitations_role_check check (role in ('OWNER', 'ADMIN', 'ACCOUNTANT', 'VIEWER'))
);

-- One open invitation per email and organization: inviting again renews it, so only the newest link works.
create unique index invitations_open_email_unique on invitations (tenant_id, email)
    where accepted_at is null and declined_at is null and revoked_at is null;

-- The holder of a link, set by the application from the token they present (ADR 0020).
create function current_token_hash() returns text
    language sql stable
    return nullif(current_setting('app.token_hash', true), '');

alter table invitations enable row level security;
alter table invitations force row level security;

-- The organization sees its invitations; the invitee is not a member yet and sees only the one their
-- link stands for. Only reading: answering it writes in the organization, like everything else.
create policy invitations_select on invitations for select
    using (tenant_id = current_tenant_id() or token_hash = current_token_hash());

create policy invitations_insert on invitations for insert
    with check (tenant_id = current_tenant_id());

create policy invitations_update on invitations for update
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id());

-- Never deleted: closed invitations show who was invited by whom (#116).
grant select, insert, update on invitations to rechnum_app;
