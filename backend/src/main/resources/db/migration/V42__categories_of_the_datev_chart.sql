-- rechnum's SKR 03 version 2 (ADR 0055) is DATEV's chart of January 2026, with nine categories in place of three, each
-- for the invoices of a direction and kind. "Bilanz und Sonstiges" is split up: a copy's change to the category of a
-- standard account follows the standard's new category again, as the old one says nothing of the new; an own account
-- of the old category keeps a balance category, which its organization can change.
-- Every organization's rows: the policies, forced on the owner too, are lifted for these two statements only.
alter table chart_copy_accounts no force row level security;

update chart_copy_accounts set category = null
where not own and category not in ('EXPENSE', 'REVENUE');

update chart_copy_accounts set category = 'OTHER_BALANCE'
where own and category = 'BALANCE_OTHER';

alter table chart_copy_accounts force row level security;
