-- The invoice a document became (ADR 0039): at most one per document, created by the run that passed
-- the gate and updated by a later run. It goes with its document when that is deleted for good.
create table invoices (
    id                 uuid        primary key default uuidv7(),
    tenant_id          uuid        not null references organizations (id),
    document_id        uuid        not null,
    -- ANALYSED, or ACTION_NEEDED when a value is doubtful or the average confidence too low (ADR 0041).
    status             text        not null,
    average_confidence integer     not null,
    -- The organization's thresholds the status was judged by: a later change of them leaves it as it is.
    average_threshold  integer     not null,
    minimum_threshold  integer     not null,
    -- When the service was provided (§ 14 Abs. 4 Nr. 6 UStG), as the rules of the normalisation found it:
    -- one day, or a period, and the rule that said so. All null if the document does not say.
    service_date       date,
    service_from       date,
    service_to         date,
    service_rule       text,
    -- The proof of what the analysis read that outlives the values (ADR 0042): the SHA-256 of the values with
    -- this invoice's salt. The audit log keeps the hash and never the values, which are personal data and go
    -- with the document (GDPR Art. 17); the salt goes with them, so the hash cannot be guessed back afterwards.
    values_salt        text        not null,
    values_hash        text        not null,
    created_at         timestamptz not null default now(),
    updated_at         timestamptz not null default now(),
    constraint invoices_tenant_id_unique unique (tenant_id, id),
    constraint invoices_one_per_document unique (document_id),
    constraint invoices_document_fk foreign key (tenant_id, document_id)
        references documents (tenant_id, id) on delete cascade,
    constraint invoices_status_check check (status in ('ANALYSED', 'ACTION_NEEDED')),
    constraint invoices_confidence_check check (average_confidence between 0 and 100),
    constraint invoices_values_hash_check check (values_hash ~ '^[0-9a-f]{64}$'),
    constraint invoices_service_check check (
        (service_rule is null and service_date is null and service_from is null and service_to is null)
        or (service_rule is not null and service_date is not null and service_from is null and service_to is null)
        or (service_rule is not null and service_date is null and service_from is not null and service_to is not null))
);

alter table invoices enable row level security;
alter table invoices force row level security;

create policy invoices_select on invoices for select
    using (tenant_id = current_tenant_id());

create policy invoices_insert on invoices for insert
    with check (tenant_id = current_tenant_id());

create policy invoices_update on invoices for update
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id());

-- Never deleted by the application: only its document's deletion removes an invoice.
grant select, insert on invoices to rechnum_app;
grant update (status, average_confidence, average_threshold, minimum_threshold, service_date, service_from,
              service_to, service_rule, values_hash, updated_at) on invoices to rechnum_app;

-- A value of an invoice as the analysis read it: what is printed, what it is as data, how sure the
-- model was, why it is doubtful and where it stands on the document.
create table invoice_fields (
    tenant_id  uuid    not null,
    invoice_id uuid    not null,
    -- Named as call A names it, with its group: identity.invoiceNumber, sender.vatId, document.kind.
    field      text    not null,
    -- As printed; null for what is not printed as a value, such as the kind of document.
    printed    text,
    -- In rechnum's notation; null if the printed text cannot be read as what it should be.
    value      text,
    confidence integer not null,
    -- Why the value is doubtful (Assessment.Doubt, Normalised.Doubt); empty if it is not.
    doubts     text[]  not null,
    -- Where it was found: the page, from 1, and its box as fractions of the page. All null unless found.
    page       integer,
    x          double precision,
    y          double precision,
    width      double precision,
    height     double precision,
    primary key (invoice_id, field),
    constraint invoice_fields_invoice_fk foreign key (tenant_id, invoice_id)
        references invoices (tenant_id, id) on delete cascade,
    constraint invoice_fields_confidence_check check (confidence between 0 and 100),
    constraint invoice_fields_place_check check (
        (page is null and x is null and y is null and width is null and height is null)
        or (page is not null and x is not null and y is not null and width is not null and height is not null))
);

alter table invoice_fields enable row level security;
alter table invoice_fields force row level security;

create policy invoice_fields_select on invoice_fields for select
    using (tenant_id = current_tenant_id());

create policy invoice_fields_insert on invoice_fields for insert
    with check (tenant_id = current_tenant_id());

create policy invoice_fields_delete on invoice_fields for delete
    using (tenant_id = current_tenant_id());

-- A later run replaces the values it read: rows are written and removed, never changed.
grant select, insert, delete on invoice_fields to rechnum_app;
