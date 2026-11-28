-- The booking key of each position's account (ADR 0053): DATEV's three-digit tax key (Steuerschlüssel) the account
-- assignment set by rule. Null for an automatic account, an invoice without input tax, or where the rule cannot tell,
-- which the position's doubts then say.
alter table invoice_position_accounts add column booking_key text;
alter table invoice_position_accounts add constraint invoice_position_accounts_booking_key_check
    check (booking_key ~ '^[0-9]{3,4}$');
-- Chosen again in its row, as the account is.
grant update (booking_key) on invoice_position_accounts to rechnum_app;
