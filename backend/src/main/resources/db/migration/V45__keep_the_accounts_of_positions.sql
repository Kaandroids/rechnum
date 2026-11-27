-- The account the assignment chose for each of an invoice's positions (ADR 0053), with its confidence and reason. It
-- goes with the invoice, and so with its document (GDPR Art. 17): the reason may repeat what the position says.
create table invoice_position_accounts (
    tenant_id     uuid        not null,
    invoice_id    uuid        not null,
    place         integer     not null,
    -- The position as it stood when its account was chosen, as a hash of its parts: once it says otherwise, the
    -- account is no longer its own.
    position_hash text        not null,
    -- Null when none of the candidates fits: the position needs a person.
    account       text,
    confidence    integer     not null,
    reason        text        not null,
    -- Why the account is doubtful (NO_ACCOUNT, OUTSIDE_CANDIDATES, NOT_IN_CHART, LOW_CONFIDENCE); empty if it is not.
    doubts        text[]      not null,
    -- The organization's minimum the confidence was judged by: a later change of it leaves the doubts as they are.
    minimum_threshold integer not null,
    run_id        uuid        not null,
    chosen_at     timestamptz not null default now(),
    primary key (invoice_id, place),
    constraint invoice_position_accounts_invoice_fk foreign key (tenant_id, invoice_id)
        references invoices (tenant_id, id) on delete cascade,
    constraint invoice_position_accounts_account_check check (account ~ '^[0-9]{4}$'),
    constraint invoice_position_accounts_confidence_check check (confidence between 0 and 100)
);

alter table invoice_position_accounts enable row level security;
alter table invoice_position_accounts force row level security;
create policy invoice_position_accounts_select on invoice_position_accounts for select
    using (tenant_id = current_tenant_id());
create policy invoice_position_accounts_insert on invoice_position_accounts for insert
    with check (tenant_id = current_tenant_id());
create policy invoice_position_accounts_update on invoice_position_accounts for update
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id());
create policy invoice_position_accounts_delete on invoice_position_accounts for delete
    using (tenant_id = current_tenant_id());
-- A position's account is chosen again in its row, never moved to another invoice, place or tenant, and never removed
-- but with its invoice, by the cascade: the application gets no more than that.
grant select, insert on invoice_position_accounts to rechnum_app;
grant update (position_hash, account, confidence, reason, doubts, minimum_threshold, run_id, chosen_at)
    on invoice_position_accounts to rechnum_app;
