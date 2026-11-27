-- The vectors the account search compares (ADR 0053, 0054). Each is kept with the hash of the text it was made of and
-- the model that made it: a text is embedded once, a changed one again, and vectors of different models are never
-- compared.

-- rechnum's standard accounts, shared by every organization: the standards hold no organization's data. One row for
-- each account of a version; a new version takes over the vector of an account whose text it did not change.
create table standard_account_vectors (
    chart     text         not null,
    version   integer      not null,
    number    text         not null,
    -- The account's category in that version, which the search filters by.
    category  text         not null,
    text_hash text         not null,
    model     text         not null,
    embedding vector(1536) not null,
    primary key (chart, version, model, number)
);

create index standard_account_vectors_text on standard_account_vectors (model, text_hash);
create index standard_account_vectors_embedding on standard_account_vectors using hnsw (embedding vector_cosine_ops);

-- Written once for a version and never changed.
grant select, insert on standard_account_vectors to rechnum_app;

-- An organization's copy's accounts it changed or added: their texts are the organization's. Replaced when the
-- account's text changes, gone with the copy.
create table chart_copy_account_vectors (
    tenant_id uuid         not null,
    copy_id   uuid         not null,
    number    text         not null,
    category  text         not null,
    text_hash text         not null,
    model     text         not null,
    embedding vector(1536) not null,
    primary key (copy_id, model, number),
    constraint chart_copy_account_vectors_copy_fk foreign key (tenant_id, copy_id)
        references chart_copies (tenant_id, id) on delete cascade
);

create index chart_copy_account_vectors_embedding on chart_copy_account_vectors
    using hnsw (embedding vector_cosine_ops);

alter table chart_copy_account_vectors enable row level security;
alter table chart_copy_account_vectors force row level security;

create policy chart_copy_account_vectors_select on chart_copy_account_vectors for select
    using (tenant_id = current_tenant_id());
create policy chart_copy_account_vectors_insert on chart_copy_account_vectors for insert
    with check (tenant_id = current_tenant_id());
create policy chart_copy_account_vectors_update on chart_copy_account_vectors for update
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id());
create policy chart_copy_account_vectors_delete on chart_copy_account_vectors for delete
    using (tenant_id = current_tenant_id());

grant select, insert, update, delete on chart_copy_account_vectors to rechnum_app;

-- The descriptions the analysis wrote of a document's positions (the step "describe"), each embedded once: the same
-- description in another document of the organization takes that one's vector rather than being embedded again. Kept
-- with the document they come from and gone with it, as everything read of a document (GDPR Art. 17, ADR 0042).
create table position_description_vectors (
    tenant_id   uuid         not null,
    document_id uuid         not null,
    text_hash   text         not null,
    model       text         not null,
    description text         not null,
    embedding   vector(1536) not null,
    created_at  timestamptz  not null default now(),
    primary key (document_id, model, text_hash),
    constraint position_description_vectors_document_fk foreign key (tenant_id, document_id)
        references documents (tenant_id, id) on delete cascade
);

create index position_description_vectors_text on position_description_vectors (tenant_id, model, text_hash);

alter table position_description_vectors enable row level security;
alter table position_description_vectors force row level security;

create policy position_description_vectors_select on position_description_vectors for select
    using (tenant_id = current_tenant_id());
create policy position_description_vectors_insert on position_description_vectors for insert
    with check (tenant_id = current_tenant_id());

grant select, insert on position_description_vectors to rechnum_app;
