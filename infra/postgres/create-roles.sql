-- The database roles of ADR 0020, for local Docker Compose and Testcontainers. Runs once, when the
-- database is created. Deployments create the same roles with their own passwords (ADR 0005).

-- Owns the schema and runs the Flyway migrations.
create role rechnum_owner login password 'rechnum_owner';

-- The application's role: no superuser, no BYPASSRLS and it owns nothing, so row-level security
-- applies to every query it runs. Its privileges are granted table by table in the migrations.
create role rechnum_app login password 'rechnum_app';

-- The public schema belongs to the database owner, so rechnum_owner may create tables in it and
-- nobody else may.
do $$
begin
    execute format('alter database %I owner to rechnum_owner', current_database());
end
$$;

-- pgvector (ADR 0054) is no trusted extension: only a superuser may create it, so it is created here,
-- once, as Cloud SQL's cloudsqlsuperuser creates it there (#374). The migration that needs it only
-- checks that it is there.
create extension if not exists vector;
