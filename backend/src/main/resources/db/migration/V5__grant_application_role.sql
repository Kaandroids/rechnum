-- The application connects as rechnum_app and gets only what it uses (ADR 0020). Every new table
-- needs its grants here as well; append-only tables never get update or delete (ADR 0016).
grant select, insert, update on users to rechnum_app;
grant select, insert, update on registration_tokens to rechnum_app;
grant select, insert, update on sessions to rechnum_app;
grant select, insert, update on refresh_tokens to rechnum_app;
grant select, insert, update on password_reset_tokens to rechnum_app;
grant select, insert, update on organizations to rechnum_app;
-- Members can be removed from an organization.
grant select, insert, update, delete on memberships to rechnum_app;
