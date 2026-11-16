-- The order the inbox is paged in (uploaded_at, id), so a page seeks to where the last one ended instead
-- of reading every newer document again (#261). Replaces the index on uploaded_at alone.
create index documents_tenant_uploaded_id on documents (tenant_id, uploaded_at desc, id desc);
drop index documents_tenant_uploaded;
