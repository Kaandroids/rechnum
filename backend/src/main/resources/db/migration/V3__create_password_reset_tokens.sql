-- Links sent to reset a forgotten password (ADR 0006). Only a SHA-256 hash of the token is stored:
-- a database leak must not yield usable links.
create table password_reset_tokens (
    id         uuid        primary key default uuidv7(),
    user_id    uuid        not null references users (id) on delete cascade,
    token_hash text        not null,
    expires_at timestamptz not null,
    used_at    timestamptz,
    created_at timestamptz not null default now(),
    constraint password_reset_tokens_hash_unique unique (token_hash)
);

create index password_reset_tokens_user_id_idx on password_reset_tokens (user_id);
