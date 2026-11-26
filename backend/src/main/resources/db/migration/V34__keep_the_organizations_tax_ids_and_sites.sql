-- What an organization is on its invoices (#442): its tax ids, once for all its sites, and every address invoices may
-- be sent to. Later used to tell whether an invoice is addressed to the organization (#443).

-- The USt-IdNr. as the analysis writes one (DE and nine digits); the Steuernummer as the organization prints it.
create table organization_tax_ids (
    tenant_id  uuid        primary key references organizations (id),
    vat_id     text,
    tax_number text,
    changed_by uuid,
    changed_at timestamptz not null,
    constraint organization_tax_ids_vat_id_check check (vat_id ~ '^DE[0-9]{9}$'),
    constraint organization_tax_ids_tax_number_check check (length(tax_number) between 1 and 40)
);

alter table organization_tax_ids enable row level security;
alter table organization_tax_ids force row level security;

create policy organization_tax_ids_select on organization_tax_ids for select
    using (tenant_id = current_tenant_id());
create policy organization_tax_ids_insert on organization_tax_ids for insert
    with check (tenant_id = current_tenant_id());
create policy organization_tax_ids_update on organization_tax_ids for update
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id());

grant select, insert on organization_tax_ids to rechnum_app;
grant update (vat_id, tax_number, changed_by, changed_at) on organization_tax_ids to rechnum_app;

-- Germany only for now (decided 2026-11-26: rechnum keeps German books), kept as a country code so others can follow.
-- One head office per organization once it has a site; the application keeps one while any site is left.
create table organization_sites (
    id          uuid        primary key default uuidv7(),
    tenant_id   uuid        not null references organizations (id),
    name        text        not null,
    street      text        not null,
    postcode    text        not null,
    city        text        not null,
    country     text        not null default 'DE',
    head_office boolean     not null default false,
    created_at  timestamptz not null default now(),
    constraint organization_sites_name_check check (length(name) between 1 and 200),
    constraint organization_sites_street_check check (length(street) <= 200),
    constraint organization_sites_postcode_check check (postcode = '' or postcode ~ '^[0-9]{5}$'),
    constraint organization_sites_city_check check (length(city) <= 100),
    constraint organization_sites_country_check check (country = 'DE')
);

create index organization_sites_tenant on organization_sites (tenant_id, created_at);
create unique index organization_sites_one_head_office on organization_sites (tenant_id) where head_office;

alter table organization_sites enable row level security;
alter table organization_sites force row level security;

create policy organization_sites_select on organization_sites for select
    using (tenant_id = current_tenant_id());
create policy organization_sites_insert on organization_sites for insert
    with check (tenant_id = current_tenant_id());
create policy organization_sites_update on organization_sites for update
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id());
create policy organization_sites_delete on organization_sites for delete
    using (tenant_id = current_tenant_id());

grant select, insert, delete on organization_sites to rechnum_app;
grant update (name, street, postcode, city, head_office) on organization_sites to rechnum_app;
