-- Test only: a tenant-owned table set up like every production one (ADR 0020), so that both
-- isolation layers can be checked before the first real one exists (TenantIsolationTest). Flyway
-- reruns a repeatable migration when it changes, so every statement can run twice.
create table if not exists tenant_probes (
    id        uuid primary key default uuidv7(),
    tenant_id uuid not null references organizations (id),
    name      text not null
);

alter table tenant_probes enable row level security;
alter table tenant_probes force row level security;

drop policy if exists tenant_probes_isolation on tenant_probes;
create policy tenant_probes_isolation on tenant_probes
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id());

grant select, insert, update, delete on tenant_probes to rechnum_app;
