# 0010. Sessions, session lifetime and logout

- Status: Accepted (reuse detection refined by [0011](0011-refresh-token-reuse-interval.md), token blacklist superseded by [0012](0012-session-revocation-list.md), completing a registration starts a session too by [0023](0023-sign-in-after-completing-registration.md))
- Date: 2026-10-20

## Context

ADR 0006 defines a refresh token valid for 14 days, rotated on every refresh, and a logout that revokes the refresh token. It leaves three questions open:

- **How logout finds the refresh token.** The refresh cookie is restricted to the path `/api/auth/refresh`, so the browser does not send it to the logout endpoint.
- **What reuse detection revokes.** "The whole session" needs a session that outlives each single refresh token.
- **How long a session may live.** If every refresh grants another 14 days, a session never ends as long as the app is opened regularly. A stolen refresh token that is refreshed in time would stay usable forever. OWASP recommends an absolute timeout in addition to the idle timeout.

## Decision

- **Session:** every successful login creates a session (table `sessions`). Refresh tokens belong to a session (table `refresh_tokens`); rotation replaces the token but keeps the session.
- **Session id in the access token:** the access token carries the session id as claim `sid`.
- **Logout:** authenticated with the access token, like every other API call. It revokes the session found by `sid`, blacklists the access token's `jti` (ADR 0006) and clears the refresh cookie. It does not read the cookie, so the cookie path stays `/api/auth/refresh`, and only the refresh endpoint needs the Origin check (ADR 0009).
- **Reuse detection:** presenting a refresh token that was already used revokes its session, including the token issued in its place.
- **Lifetime:** a session ends after 14 days without a refresh (idle timeout) or 30 days after login (absolute timeout), whichever comes first. A refresh token never expires later than its session.
- Both timeouts are named constants in code, not configuration, so a deployment cannot extend them without a reviewed change.

## Consequences

- Users log in again at least every 30 days, even when they use the app daily.
- Sessions are stored rows, so listing and revoking them (#23) and revoking all of them on password reset (#15) need no new model.
- A logout needs a valid access token. If it has expired, the app refreshes first; if the session is already gone, there is nothing left to revoke and the app only discards its in-memory token.
