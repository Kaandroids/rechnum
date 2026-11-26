-- rechnum's standard charts are used as they are; an organization adapts its own named copies (ADR 0055, #456). A copy
-- keeps only what differs from its standard: every other account is the standard's, and follows it.
create table chart_copies (
    id         uuid        primary key default uuidv7(),
    tenant_id  uuid        not null references organizations (id),
    name       text        not null,
    standard   text        not null,
    created_at timestamptz not null default now(),
    constraint chart_copies_name_check check (length(name) between 1 and 80),
    constraint chart_copies_standard_check check (standard in ('SKR03', 'SKR04')),
    constraint chart_copies_tenant_id_key unique (tenant_id, id)
);

-- A name once per organization, whatever the case.
create unique index chart_copies_name on chart_copies (tenant_id, lower(name));

alter table chart_copies enable row level security;
alter table chart_copies force row level security;

create policy chart_copies_select on chart_copies for select using (tenant_id = current_tenant_id());
create policy chart_copies_insert on chart_copies for insert with check (tenant_id = current_tenant_id());
create policy chart_copies_update on chart_copies for update
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id());
create policy chart_copies_delete on chart_copies for delete using (tenant_id = current_tenant_id());

grant select, insert, delete on chart_copies to rechnum_app;
grant update (name) on chart_copies to rechnum_app;

-- What a copy changes of a standard account, an account of its own, or one it does not use. Its texts are null where
-- the copy keeps the standard's, as for an account only not used.
create table chart_copy_accounts (
    tenant_id   uuid    not null,
    copy_id     uuid    not null,
    number      text    not null,
    name        text,
    category    text,
    description text,
    fits_for    text[],
    not_for     text[],
    own         boolean not null default false,
    unused      boolean not null default false,
    primary key (copy_id, number),
    constraint chart_copy_accounts_copy_fk foreign key (tenant_id, copy_id)
        references chart_copies (tenant_id, id) on delete cascade,
    constraint chart_copy_accounts_number_check check (number ~ '^[0-9]{4}$'),
    -- An own account is described in full; the standard says nothing of it.
    constraint chart_copy_accounts_own_check check (
        not own or (name is not null and category is not null and description is not null))
);

alter table chart_copy_accounts enable row level security;
alter table chart_copy_accounts force row level security;

create policy chart_copy_accounts_select on chart_copy_accounts for select using (tenant_id = current_tenant_id());
create policy chart_copy_accounts_insert on chart_copy_accounts for insert
    with check (tenant_id = current_tenant_id());
create policy chart_copy_accounts_update on chart_copy_accounts for update
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id());
create policy chart_copy_accounts_delete on chart_copy_accounts for delete using (tenant_id = current_tenant_id());

-- Written when a copy is made of another, and gone with its copy. Changing an account comes with its own change log
-- entries (#457), and its grant with it.
grant select, insert, delete on chart_copy_accounts to rechnum_app;

-- The chart in use is a standard or one of the organization's copies; a copy in use cannot be deleted.
alter table organization_charts alter column chart drop not null;
alter table organization_charts add column copy_id uuid;
alter table organization_charts add constraint organization_charts_copy_fk foreign key (tenant_id, copy_id)
    references chart_copies (tenant_id, id);
alter table organization_charts add constraint organization_charts_one_check check ((chart is null) <> (copy_id is null));
grant update (copy_id) on organization_charts to rechnum_app;
