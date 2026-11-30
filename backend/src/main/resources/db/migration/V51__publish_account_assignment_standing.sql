-- What the analysis module lets other modules read of an invoice's account assignment in their own queries (ADR
-- 0044): the status of its last run, so a list of invoices can say which one left a position without an account
-- (#491). A cancelled run says nothing: the trash or a newer run ended it. Only these columns; a module never reads
-- analysis_runs itself.
-- security_invoker: the reader's row-level security applies, as on the table (ADR 0020).
create view account_assignment_standing with (security_invoker = true) as
    select distinct on (tenant_id, document_id) tenant_id, document_id, status
    from analysis_runs
    where pipeline = 'ACCOUNTS' and status <> 'CANCELLED'
    order by tenant_id, document_id, created_at desc, id desc;

grant select on account_assignment_standing to rechnum_app;

-- The view is read for every invoice a list or its counts judge: its last run is one row of this index.
create index analysis_runs_last_assignment on analysis_runs (tenant_id, document_id, created_at desc, id desc)
    where pipeline = 'ACCOUNTS' and status <> 'CANCELLED';
