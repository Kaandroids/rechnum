-- The hash of the description the account was chosen for (ADR 0053), by which its vector is kept with the document:
-- learning compares a new position's description with those of positions a person chose an account for.
alter table invoice_position_accounts add column description_hash text;

grant update (description_hash) on invoice_position_accounts to rechnum_app;
