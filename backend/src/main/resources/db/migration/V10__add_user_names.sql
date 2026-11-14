-- The name users are shown by (#159). Optional: accounts made before names were asked have none and
-- are shown by their email address. Stored as given, trimmed; blank parts are stored as null. The
-- length is PersonName.MAX_LENGTH, which the API checks first.
alter table users
    add column first_name text,
    add column last_name  text,
    add constraint users_first_name_length check (char_length(first_name) between 1 and 100),
    add constraint users_last_name_length check (char_length(last_name) between 1 and 100);
