-- Who put a document in the trash, shown there (#263); kept when their account is deleted, as the
-- uploader is.
alter table documents add column discarded_by uuid references users (id) on delete set null;
grant update (discarded_by) on documents to rechnum_app;

-- Deleting for good, from the trash only (ADR 0030, ADR 0031): a document outside it cannot be
-- deleted by the application, whatever its code does. Each deletion is recorded in the audit log.
create policy documents_delete on documents for delete
    using (tenant_id = current_tenant_id() and discarded_at is not null);
grant delete on documents to rechnum_app;
