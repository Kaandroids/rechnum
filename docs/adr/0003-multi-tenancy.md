# 0003. Multi-tenancy: shared schema with tenant_id and RLS

- Status: Accepted, tenant context specified by 0019, database roles and RLS by 0020
- Date: 2026-10-18

## Context

rechnum is a multi-tenant SaaS that stores invoices of many organizations. A data leak between tenants would be critical, both for customer trust and under the data processing agreements (AVV, GDPR Art. 28). Options considered:

1. Shared schema with a `tenant_id` column
2. One schema per tenant
3. One database per tenant

Options 2 and 3 give stronger isolation but make migrations, operations and cost grow with the number of tenants.

## Decision

- Use a shared schema; every tenant-owned table has a non-null `tenant_id`.
- Isolation is enforced in two independent layers:
  1. Application: Hibernate `@TenantId` adds the tenant filter to every query automatically.
  2. Database: PostgreSQL Row-Level Security policies restrict rows to the current tenant, set per transaction (e.g. `app.tenant_id`).
- The current tenant comes from the authenticated JWT, never from request parameters.
- The same rule applies outside the database: Redis keys and file storage paths are prefixed with the tenant id.

## Consequences

- One set of migrations, low cost, scales to many tenants.
- A missing filter in application code (e.g. a native query) is still blocked by RLS.
- The database role used by the application must not bypass RLS (no superuser, no `BYPASSRLS`).
- If a large customer requires physical isolation later, a hybrid model (dedicated database for that tenant) remains possible.
