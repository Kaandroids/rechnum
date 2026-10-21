# 0020. Database roles and row-level security

- Status: Accepted
- Date: 2026-10-21

## Context

ADR 0003 isolates tenants in two layers: Hibernate adds the tenant filter, and PostgreSQL row-level security (RLS) blocks what the application layer misses. RLS only protects if the application cannot switch it off: the owner of a table and roles with `BYPASSRLS` or superuser rights skip the policies. Connections are pooled, so a tenant setting must never survive into the next use of a connection.

## Decision

- **Two roles.**
  - `rechnum_owner` owns the schema. Flyway runs migrations with it.
  - `rechnum_app` is the role the application connects with. It owns nothing, is no superuser and has no `BYPASSRLS`. It gets only the privileges it needs, table by table; append-only tables (audit log, messages, ADR 0016) get no `UPDATE` or `DELETE`.
  - Both have their own credentials from the environment (ADR 0005). Local compose and Testcontainers create the same two roles.
- **Policies.** Every tenant-owned table has `tenant_id`, `ENABLE` and `FORCE ROW LEVEL SECURITY`, and a policy that allows reading and writing rows only where `tenant_id` equals the current tenant.
- **Current tenant per connection use.** When the application takes a connection from the pool for work in a tenant, it sets `app.tenant_id` (from the access token, ADR 0019); when the connection goes back to the pool, the setting is reset. Without a setting, `current_setting('app.tenant_id', true)` is null and the policies match no row, so a missing tenant fails closed.
- **Tables across tenants.** Some tables serve a user in several organizations, for example memberships when listing a user's organizations. Their policies also allow the rows of the current user (`app.user_id`, set the same way). Tables without tenant data (users, sessions, tokens) have no RLS.
- **No bypass at runtime.** Jobs that touch several tenants, such as the yearly deletion (ADR 0017), process one tenant after another with that tenant set. No role used by the application bypasses RLS.
- A test proves that `rechnum_app` cannot read or write another tenant's rows with plain SQL, without Hibernate's filter.

## Consequences

- A forgotten filter, a native query or a bug in the tenant handling of the application still cannot cross tenants.
- Deployments need two database users and secrets; migrations and the application use different credentials.
- Every migration that adds a tenant-owned table must add its policy and grants; a test fails when a table has `tenant_id` but no policy.
- Setting the tenant costs one statement per connection use.
