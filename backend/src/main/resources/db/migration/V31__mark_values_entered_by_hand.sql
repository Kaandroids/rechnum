-- A value a person entered for an invoice the analysis could not read (ADR 0049), told apart from a change of a value
-- the analysis read: the invoice says it was entered by hand, not changed without a reason.
alter table invoice_value_changes add column entered_by_hand boolean not null default false;
