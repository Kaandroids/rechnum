# 0012. Revoke access tokens by session

- Status: Accepted
- Date: 2026-10-20

## Context

ADR 0006 and ADR 0010 put the `jti` of the access token on a Redis blacklist at logout. That only blocks the token of the request that logged out. Every tab holds its own access token for the same session, and a session revoked by reuse detection (ADR 0010) or, later, by a password reset (#15) or the session list (#23) has no request whose `jti` we could blacklist. Those access tokens would stay valid for up to 15 minutes, including the one an attacker obtained with a stolen refresh token.

The blacklist is checked on every authenticated request, so we also need to decide what happens when Redis is unavailable.

## Decision

- Whenever a session is revoked, for whatever reason, its id is written to Redis as `rechnum:revoked-session:<sid>`. The entry expires when the last access token of that session can no longer be valid: the access token validity plus the clock skew the decoder allows.
- Every request authenticated with an access token is rejected with `401` if its `sid` is on that list. This replaces the `jti` blacklist of ADR 0006 and ADR 0010. The `jti` stays in the token for audit purposes (#26).
- **Fail closed:** if Redis cannot be reached, the check does not pass. Authenticated requests get `503`, and revocations fail instead of silently not reaching Redis. A logged-out token must never be accepted, even at the price of an outage. The Redis command timeout is short, so that requests fail fast instead of hanging.

## Consequences

- Logout, reuse detection, password reset and session management block all access tokens of a session at once.
- Redis is on the critical path of every authenticated request; its availability is the availability of the API. Cloud Run deployments need a highly available Redis (Memorystore Standard tier).
- Public endpoints (registration, login, refresh) do not depend on Redis for this check.
