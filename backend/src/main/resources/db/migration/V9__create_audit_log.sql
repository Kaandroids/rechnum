-- The audit log (ADR 0004, ADR 0016, #116): who changed what in an organization, when, from which
-- value to which. Stored once, in the tenant that owns the data.
create table audit_log (
    id            uuid        primary key default uuidv7(),
    tenant_id     uuid        not null references organizations (id),
    -- Position in the organization's chain, set by the chain trigger.
    seq           bigint      not null,
    occurred_at   timestamptz not null,
    -- No reference to users: entries outlive accounts. A copy of who acted stays instead (ADR 0017).
    actor_user_id uuid,
    actor_email   text,
    actor_role    text,
    -- The organization the actor acted from; an advisor firm through a mandate (ADR 0004, ADR 0021).
    actor_org_id  uuid,
    mandate_id    uuid,
    action        text        not null,
    target_type   text,
    target_id     uuid,
    old_value     jsonb,
    new_value     jsonb,
    prev_hash     text        not null,
    hash          text        not null,
    constraint audit_log_seq_unique unique (tenant_id, seq)
);

-- The content an entry's hash covers, in a form that does not depend on session settings such as
-- the time zone, so the chain can be verified anywhere.
create function audit_log_hash(entry audit_log) returns text
    language sql stable
    return encode(sha256(convert_to(entry.prev_hash || jsonb_build_object(
        'id', entry.id,
        'tenant_id', entry.tenant_id,
        'seq', entry.seq,
        'occurred_at', to_char(entry.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'actor_user_id', entry.actor_user_id,
        'actor_email', entry.actor_email,
        'actor_role', entry.actor_role,
        'actor_org_id', entry.actor_org_id,
        'mandate_id', entry.mandate_id,
        'action', entry.action,
        'target_type', entry.target_type,
        'target_id', entry.target_id,
        'old_value', entry.old_value,
        'new_value', entry.new_value)::text, 'UTF8')), 'hex');

-- Chains every new entry to the previous one of its organization (GoBD: changes must stay
-- detectable). The database sets the position, the time and both hashes, so no caller can insert
-- an entry outside the chain. Entries of one organization are chained one after another.
create function audit_log_chain() returns trigger
    language plpgsql
as $$
declare
    previous audit_log%rowtype;
begin
    perform pg_advisory_xact_lock(hashtextextended('audit_log:' || new.tenant_id::text, 0));
    select * into previous from audit_log where tenant_id = new.tenant_id order by seq desc limit 1;
    new.seq := coalesce(previous.seq, 0) + 1;
    new.occurred_at := clock_timestamp();
    new.prev_hash := coalesce(previous.hash, repeat('0', 64));
    new.hash := audit_log_hash(new);
    return new;
end
$$;

create trigger audit_log_chain
    before insert on audit_log
    for each row execute function audit_log_chain();

-- Append-only (ADR 0016): the application's role has no update or delete privilege, and this
-- trigger also stops the owner of the table. The yearly deletion (ADR 0017) will get its own way.
create function audit_log_append_only() returns trigger
    language plpgsql
as $$
begin
    raise exception 'audit log entries cannot be changed or deleted'
        using errcode = 'insufficient_privilege';
end
$$;

create trigger audit_log_append_only
    before update or delete or truncate on audit_log
    for each statement execute function audit_log_append_only();

-- The first entry of the organization's chain that does not match: a changed entry, a broken link,
-- or a gap in the positions. Null when the chain is intact. The chain alone does not stop someone
-- with full access to the database who rewrites everything after a change, or removes entries from
-- the end; the daily signed head of the chain shows that (ADR 0018). Runs with the caller's
-- row-level security.
create function audit_log_first_broken_entry(organization uuid) returns bigint
    language sql stable
    return (
        select min(seq) from (
            select seq,
                   hash <> audit_log_hash(entry)
                       or prev_hash <> lag(hash, 1, repeat('0', 64)) over (order by seq)
                       or seq <> lag(seq, 1, 0::bigint) over (order by seq) + 1 as broken
            from audit_log entry
            where tenant_id = organization
        ) checked
        where broken);

alter table audit_log enable row level security;
alter table audit_log force row level security;

create policy audit_log_select on audit_log for select
    using (tenant_id = current_tenant_id());

create policy audit_log_insert on audit_log for insert
    with check (tenant_id = current_tenant_id());

grant select, insert on audit_log to rechnum_app;
