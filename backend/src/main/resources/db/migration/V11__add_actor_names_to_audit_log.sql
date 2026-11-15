-- The actor's name at the time, beside the email address and the role (ADR 0017, ADR 0024): an entry
-- still says who acted once the account is deleted. Likewise the member an entry is about, as they
-- were then: the log does not follow a former member to their current address.
alter table audit_log
    add column actor_first_name  text,
    add column actor_last_name   text,
    add column target_email      text,
    add column target_first_name text,
    add column target_last_name  text;

-- The hash covers the names only where they are set, so the entries written before keep the hash
-- they have and the chain stays verifiable (ADR 0024). Fields added later follow the same rule.
create or replace function audit_log_hash(entry audit_log) returns text
    language sql stable
    return encode(sha256(convert_to(entry.prev_hash || (jsonb_build_object(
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
        'new_value', entry.new_value)
        || jsonb_strip_nulls(jsonb_build_object(
            'actor_first_name', entry.actor_first_name,
            'actor_last_name', entry.actor_last_name,
            'target_email', entry.target_email,
            'target_first_name', entry.target_first_name,
            'target_last_name', entry.target_last_name)))::text, 'UTF8')), 'hex');
