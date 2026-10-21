-- Organizations are the tenants (ADR 0003, ADR 0004): the id of an organization is the tenant_id of
-- everything it owns. Every organization is a company until advisor firms and mandates exist.
create table organizations (
    id         uuid        primary key default uuidv7(),
    name       text        not null,
    type       text        not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    version    bigint      not null default 0,
    constraint organizations_type_check check (type in ('COMPANY'))
);

-- Memberships link a user to an organization. Roles live here, never on the user (ADR 0007), so a
-- user can have a different role in every organization they belong to.
create table memberships (
    id         uuid        primary key default uuidv7(),
    tenant_id  uuid        not null references organizations (id),
    user_id    uuid        not null references users (id) on delete cascade,
    role       text        not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    version    bigint      not null default 0,
    constraint memberships_user_unique unique (tenant_id, user_id),
    constraint memberships_role_check check (role in ('OWNER', 'ADMIN', 'ACCOUNTANT', 'VIEWER'))
);

-- Lists the organizations of a user; lookups by organization use the unique constraint.
create index memberships_user_id_idx on memberships (user_id);
