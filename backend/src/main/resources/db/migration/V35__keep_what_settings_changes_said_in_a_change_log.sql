-- What a change of the tax ids or the sites said, field by field (ADR 0051): the audit entry names the fields only, as
-- they can be a sole trader's home address or own tax number (GDPR Art. 17). Written once with the change, never
-- changed; goes with the organization.
create table organization_setting_changes (
    id         uuid        primary key default uuidv7(),
    tenant_id  uuid        not null references organizations (id),
    -- The audit entry's action it belongs to, such as organization.site_changed.
    action     text        not null,
    -- The site; null for the tax ids.
    site_id    uuid,
    field      text        not null,
    -- Null where the field had, or has now, no value.
    before     text,
    after      text,
    changed_by uuid        not null,
    changed_at timestamptz not null default now()
);

create index organization_setting_changes_tenant on organization_setting_changes (tenant_id, changed_at);

alter table organization_setting_changes enable row level security;
alter table organization_setting_changes force row level security;

create policy organization_setting_changes_select on organization_setting_changes for select
    using (tenant_id = current_tenant_id());
create policy organization_setting_changes_insert on organization_setting_changes for insert
    with check (tenant_id = current_tenant_id());

grant select, insert on organization_setting_changes to rechnum_app;

-- Who changed the tax ids and when is in the change log now.
alter table organization_tax_ids drop column changed_by;
alter table organization_tax_ids drop column changed_at;
