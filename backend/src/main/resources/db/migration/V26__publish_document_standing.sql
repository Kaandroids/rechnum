-- What the document module lets other modules read of its documents in their own queries (ADR 0044):
-- a list of invoices is narrowed and ordered by its documents' arrival and trash, which a module can
-- only do in SQL. Only these columns; a module never reads the documents table itself.
-- security_invoker: the reader's row-level security applies, as on the table (ADR 0020).
create view document_standing with (security_invoker = true) as
    select id, tenant_id, file_name, uploaded_at, discarded_at
    from documents;

grant select on document_standing to rechnum_app;
