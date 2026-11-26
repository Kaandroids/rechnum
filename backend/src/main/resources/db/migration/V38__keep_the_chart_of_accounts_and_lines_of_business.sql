-- What the account assignment needs of an organization (#445, ADR 0053, 0055): the chart of accounts it books with, and
-- what it earns its money with. Who changed them and how is in the change log (ADR 0051).

-- SKR 03 or SKR 04; none until the organization chooses, and until then no accounts are proposed.
create table organization_charts (
    tenant_id uuid primary key references organizations (id),
    chart     text not null,
    constraint organization_charts_chart_check check (chart in ('SKR03', 'SKR04'))
);

alter table organization_charts enable row level security;
alter table organization_charts force row level security;

create policy organization_charts_select on organization_charts for select
    using (tenant_id = current_tenant_id());
create policy organization_charts_insert on organization_charts for insert
    with check (tenant_id = current_tenant_id());
create policy organization_charts_update on organization_charts for update
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id());

grant select, insert on organization_charts to rechnum_app;
grant update (chart) on organization_charts to rechnum_app;

-- Several, in the order given: one from rechnum's list by its stable code, or one in the organization's own words. One
-- of them is the main line of business. Replaced as a whole when changed.
create table organization_lines_of_business (
    tenant_id uuid    not null references organizations (id),
    position  integer not null,
    code      text,
    own       text,
    main      boolean not null default false,
    primary key (tenant_id, position),
    constraint organization_lines_of_business_one_check check ((code is null) <> (own is null)),
    constraint organization_lines_of_business_own_check check (length(own) between 1 and 80)
);

-- No doubles, own words whatever the case, apart from the codes: own words "Retail" are not the code RETAIL. One main
-- line of business.
create unique index organization_lines_of_business_once
    on organization_lines_of_business (tenant_id, coalesce(code, 'own:' || lower(own)));
create unique index organization_lines_of_business_one_main
    on organization_lines_of_business (tenant_id) where main;

alter table organization_lines_of_business enable row level security;
alter table organization_lines_of_business force row level security;

create policy organization_lines_of_business_select on organization_lines_of_business for select
    using (tenant_id = current_tenant_id());
create policy organization_lines_of_business_insert on organization_lines_of_business for insert
    with check (tenant_id = current_tenant_id());
create policy organization_lines_of_business_delete on organization_lines_of_business for delete
    using (tenant_id = current_tenant_id());

grant select, insert, delete on organization_lines_of_business to rechnum_app;
