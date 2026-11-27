-- The second pipeline (ADR 0053, 0056): the account assignment of a recorded invoice runs as a run of its own, in the
-- same tables as the reading of its document. A document has at most one invoice, so its runs stay the document's; the
-- pipeline tells them apart. Every run so far read a document.
alter table analysis_runs add column pipeline text not null default 'DOCUMENT';
alter table analysis_runs add constraint analysis_runs_pipeline_check check (pipeline in ('DOCUMENT', 'ACCOUNTS'));

-- What of the invoice an assignment was queued for, as a hash: its positions, counterparty and tax case. A change of
-- the invoice that leaves them as they are starts no new assignment. Null for a document's reading.
alter table analysis_runs add column inputs_hash text;
alter table analysis_runs add constraint analysis_runs_inputs_hash_check
    check ((pipeline = 'ACCOUNTS') = (inputs_hash is not null));

-- One active run per document and pipeline: the assignment may run while nothing reads the document, never twice.
drop index analysis_runs_one_active;
create unique index analysis_runs_one_active on analysis_runs (document_id, pipeline)
    where status in ('QUEUED', 'RUNNING');
