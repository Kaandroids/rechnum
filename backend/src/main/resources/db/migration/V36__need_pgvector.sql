-- Account assignment searches by meaning (ADR 0054): vectors of positions and accounts, compared by
-- cosine distance. pgvector is no trusted extension, so a superuser creates it with the database
-- (infra/postgres/create-roles.sql, and in Cloud SQL its cloudsqlsuperuser, #374); here it is only
-- required, so a database without it fails here, not at the first search.
create extension if not exists vector;
