-- Login sessions (ADR 0010). Like users, sessions belong to a person, not to a tenant, so these
-- tables have no tenant_id and no RLS policy.
-- expires_at is the absolute timeout: 30 days after login, no refresh extends it.
create table sessions (
    id         uuid        primary key default uuidv7(),
    user_id    uuid        not null references users (id) on delete cascade,
    expires_at timestamptz not null,
    revoked_at timestamptz,
    created_at timestamptz not null default now()
);

create index sessions_user_id_idx on sessions (user_id);

-- Refresh tokens are rotated on every refresh; used tokens stay as rows so that reusing one can be
-- detected and its session revoked (ADR 0006, ADR 0010). Only a SHA-256 hash is stored: a database
-- leak must not yield usable tokens. expires_at is the idle timeout of the session.
create table refresh_tokens (
    id         uuid        primary key default uuidv7(),
    session_id uuid        not null references sessions (id) on delete cascade,
    token_hash text        not null,
    expires_at timestamptz not null,
    used_at    timestamptz,
    created_at timestamptz not null default now(),
    constraint refresh_tokens_hash_unique unique (token_hash)
);

create index refresh_tokens_session_id_idx on refresh_tokens (session_id);
