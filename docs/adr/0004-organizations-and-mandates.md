# 0004. Organizations, memberships and advisor mandates

- Status: Accepted, retention specified by 0017, audit log evidence extended by 0018, advisor firms and mandate setup specified by 0021
- Date: 2026-10-18

## Context

- A company account is shared by several users with different permissions.
- Billing (plan, payment method) belongs to the account, not to individual users.
- Companies work with tax advisors (Steuerberater, STB). An STB serves many companies and a company may change its STB.
- When a company and its STB part ways, the audit logs of their shared period must remain available to both sides: the STB keeps access to logs from the mandate period, but must not see anything created afterwards.

## Decision

### Model

- **User**: a single global identity (login credentials, 2FA).
- **Organization**: the tenant. Type `COMPANY` or `ADVISOR_FIRM`. Each organization has its own subscription and billing.
- **Membership**: links a user to an organization with one or more roles (e.g. `OWNER`, `ADMIN`, `ACCOUNTANT`, `VIEWER`). A user can be a member of several organizations.
- **Mandate**: a relation from an advisor organization to a client organization with a scope (allowed permissions), `valid_from`, `valid_to` (null while active) and the advisor users assigned to it.

### Access

- Advisor users are not members of the client organization. Their access comes only through an active mandate.
- Effective permissions of an advisor user in a client organization = their role in the advisor firm ∩ the mandate scope.
- A mandate is never deleted. Ending it sets `valid_to`; ended mandates are kept for the legal retention period.

### Audit log

- Audit log entries are stored once, in the tenant that owns the data. They are never copied between tenants.
- Each entry records `tenant_id`, `actor_user_id`, `actor_org_id` and, if the action was performed through a mandate, `mandate_id`.
- Entries are append-only and hash-chained (`prev_hash`, `hash`) so tampering is detectable (GoBD).
- Visibility:
  - The owning organization sees all of its entries, including actions performed by advisors.
  - An advisor organization sees a client's entries only if their timestamp falls inside one of its mandate periods with that client. Ended periods stay visible; time outside any mandate is never visible.
- Visibility is enforced by an RLS policy as well as in application code.

## Consequences

- Re-engagement (a new mandate after a gap) is handled naturally: each mandate is its own time window.
- The audit log has a single source of truth, which keeps integrity checks simple.
- Every request needs an explicit context: acting user, acting organization and, for advisors, the mandate.

## Open questions

1. After a mandate ends, may the advisor keep read-only access to invoices from that period (STB file retention, StBerG §66), or only to the audit logs? Needs legal review.
2. Who starts a mandate? Proposal: the advisor invites, the client approves and sets the scope.
3. Who pays: each organization separately, or the advisor firm on behalf of its clients?
4. Exact retention periods for logs and documents (8–10 years depending on document type). Needs legal review.

## Implementation order

1. Users, organizations, memberships, roles (single organization type), sign-up and login
2. Multi-tenancy infrastructure (`tenant_id`, Hibernate `@TenantId`, RLS)
3. Audit log foundation (append-only, hash chain)
4. Organization types and mandates
5. Subscriptions and billing
