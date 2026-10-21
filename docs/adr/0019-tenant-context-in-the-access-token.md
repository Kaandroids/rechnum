# 0019. Tenant context in the access token

- Status: Accepted
- Date: 2026-10-21

## Context

Every tenant-owned request must know which organization it acts for, and ADR 0003 requires that this comes from the token, never from request parameters. A user can belong to several organizations (ADR 0004), and the roles of a membership can change or the membership can end at any time.

All tabs of a browser share one session and its refresh cookie (ADR 0010, 0011). If the selected organization were stored on the session, switching it in one tab would silently move every other tab to that organization at its next refresh, while it still shows the previous organization's data.

## Decision

- **`org` claim.** An access token can carry the id of one organization (`org`). Tenant-owned endpoints take the tenant only from this claim. A token without `org` reaches only endpoints that need no tenant: signing out, listing the user's organizations, creating an organization, accepting an invitation.
- **Selected per tab, not per session.** The organization is chosen when an access token is issued:
  - `POST /api/auth/organization` with an organization id issues an access token for it, using the current access token.
  - The refresh request may name an organization; the new access token is issued for it.
  - In both cases the user must be a member, otherwise the request fails with `403`.
  The session stores no organization. The frontend keeps the selected organization per tab and remembers the last one as the default for new tabs.
- **Roles are not in the token.** Every request to a tenant-owned endpoint loads the membership of the user in the token's organization. Without a membership the request fails with `403`; the role comes from the membership. A role change or a removal takes effect with the next request, not after the access token expires.
- The membership lookup is a single indexed query per request; it can be cached for the length of a request, not longer.

## Consequences

- Tabs can work in different organizations at the same time without affecting each other.
- Switching the organization needs no new login and no new session; it costs one request.
- Removing a member cuts off access immediately, even with a still valid access token.
- Every tenant-owned request costs one membership query.
- Organization ids in the frontend are not secret; access is decided by the membership check, not by knowing the id.
