-- Every organization keeps at least one owner, so somebody can always manage it and its archive
-- (#115, ADR 0016). The application checks this first and answers with a clear error; this trigger
-- holds on every other path too, such as a membership removed with its user account. The query
-- runs under row-level security: without the organization as tenant it finds no owner and fails
-- closed.
create function memberships_keep_an_owner() returns trigger
    language plpgsql
as $$
begin
    if old.role = 'OWNER'
        and not exists (select 1 from memberships where tenant_id = old.tenant_id and role = 'OWNER') then
        raise exception 'organization % needs another owner first', old.tenant_id
            using errcode = 'check_violation';
    end if;
    return null;
end
$$;

create trigger memberships_keep_an_owner
    after update of role or delete on memberships
    for each row execute function memberships_keep_an_owner();
