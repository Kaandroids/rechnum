# 0007. Customer roles and platform staff access

- Status: Accepted
- Date: 2026-10-19

## Context

Two kinds of privileged users exist:

- Customer-side roles: owners, admins, accountants and viewers of an organization. They only access data of their own organization.
- Platform staff: rechnum employees in support or platform administration. Their work can require access across tenants.

Staff accounts that can bypass tenant isolation are the most dangerous accounts in the system. If they live in the same user table and login as customers, a single bug in the customer login or role handling (for example a user changing their own role) could expose every tenant. Access to customer data by our staff also has to be defined in the data processing agreement (AVV, GDPR Art. 28), and tax advisor data is subject to professional secrecy (§ 203 StGB).

## Decision

- Customer roles are not stored on the user. They belong to the membership between a user and an organization (ADR 0004). The `users` table has no role column.
- Platform staff do not use the customer login and have no accounts in the customer user table.
- Internal tools (admin and support console) run as a separate application. Staff sign in with company SSO behind GCP Identity-Aware Proxy, with MFA enforced by the identity provider.
- Staff access to customer data requires the customer's consent, is time-limited and is recorded in the audit log.

## Consequences

- A bug in the customer login or role handling affects at most one tenant, never all of them.
- We do not build password, MFA or offboarding flows for staff; the company identity provider handles them.
- The admin console is a separate deployment with its own access path (#31). Until it exists, there is no staff access to customer data in the application.
