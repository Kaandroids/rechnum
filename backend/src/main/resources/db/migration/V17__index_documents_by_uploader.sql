-- Who uploaded documents, to filter the inbox by (#317): read once each time the inbox opens.
create index documents_tenant_uploaded_by on documents (tenant_id, uploaded_by) where uploaded_by is not null;
