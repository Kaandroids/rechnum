-- The list of invitations looks for a later invitation of a declined address (#251), whatever became of it; the
-- unique index covers only open invitations.
create index invitations_tenant_email on invitations (tenant_id, email, created_at);
