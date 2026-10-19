-- Users are global identities, not tenant-owned (ADR 0004): one user can belong to several
-- organizations, so this table has no tenant_id and no RLS policy. Roles live on memberships,
-- never on the user (ADR 0007). A user row exists only after the email was verified (ADR 0008).
create table users (
    id            uuid        primary key default uuidv7(),
    email         text        not null,
    password_hash text        not null,
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now(),
    version       bigint      not null default 0,
    constraint users_email_unique unique (email),
    -- Emails are normalized to lower case before storing, so uniqueness is case-insensitive.
    constraint users_email_lowercase check (email = lower(email))
);

-- Links sent to complete a registration (ADR 0008). Only a SHA-256 hash of the token is stored:
-- a database leak must not yield usable links.
create table registration_tokens (
    id         uuid        primary key default uuidv7(),
    email      text        not null,
    token_hash text        not null,
    expires_at timestamptz not null,
    used_at    timestamptz,
    created_at timestamptz not null default now(),
    constraint registration_tokens_hash_unique unique (token_hash),
    constraint registration_tokens_email_lowercase check (email = lower(email))
);

create index registration_tokens_email_idx on registration_tokens (email);
