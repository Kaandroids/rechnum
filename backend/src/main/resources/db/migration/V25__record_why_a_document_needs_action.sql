-- Why the analysis stopped a document and asks a person to act on it (ADR 0043): it is no invoice,
-- or its file holds several documents. Apart from the state, which says whether it is in doubt as a
-- copy (ADR 0031): a document can be both, and each clears in its own way. Null while nothing stops
-- it; written and cleared by the analysis only.
alter table documents
    add column action_reason text,
    add constraint documents_action_reason_check
        check (action_reason is null or action_reason in ('NOT_AN_INVOICE', 'SEVERAL_DOCUMENTS'));

grant update (action_reason) on documents to rechnum_app;
