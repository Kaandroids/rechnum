-- Row-level security, the database layer of tenant isolation (ADR 0003, ADR 0020). The application
-- sets app.tenant_id and app.user_id on every connection it takes from the pool; an empty setting
-- is null here, so a request without a tenant matches no tenant's rows.
create function current_tenant_id() returns uuid
    language sql stable
    return nullif(current_setting('app.tenant_id', true), '')::uuid;

create function current_user_id() returns uuid
    language sql stable
    return nullif(current_setting('app.user_id', true), '')::uuid;

-- Forced, so the policies also apply to the table owner.
alter table memberships enable row level security;
alter table memberships force row level security;

-- Members of the current organization see each other; a user also sees their own memberships in
-- other organizations, to list them before selecting one (ADR 0019).
create policy memberships_select on memberships for select
    using (tenant_id = current_tenant_id() or user_id = current_user_id());

-- Changes only in the current organization, so a user cannot add themselves to another one.
create policy memberships_insert on memberships for insert
    with check (tenant_id = current_tenant_id());

create policy memberships_update on memberships for update
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id());

create policy memberships_delete on memberships for delete
    using (tenant_id = current_tenant_id());

-- An organization is the tenant itself, so its id takes the place of tenant_id.
alter table organizations enable row level security;
alter table organizations force row level security;

create policy organizations_select on organizations for select
    using (id = current_tenant_id()
        or id in (select tenant_id from memberships where user_id = current_user_id()));

-- Creating an organization acts in it from the start.
create policy organizations_insert on organizations for insert
    with check (id = current_tenant_id());

create policy organizations_update on organizations for update
    using (id = current_tenant_id())
    with check (id = current_tenant_id());
