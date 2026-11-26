-- An organization changes the accounts of its copies of a chart (#457, ADR 0055), each change in the change log with
-- the copy it was made in. The copy's id stays when the copy is deleted: the change log keeps what was.
alter table organization_setting_changes add column chart_copy_id uuid;

grant update (name, category, description, fits_for, not_for, unused) on chart_copy_accounts to rechnum_app;
