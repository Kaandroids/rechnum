# 0006. Authentication: own JWT with in-memory access token and refresh cookie

- Status: Accepted (registration flow superseded by [0008](0008-email-first-registration.md), refresh CSRF protection extended by [0009](0009-origin-check-on-refresh-cookie.md), sessions and logout specified by [0010](0010-sessions-and-logout.md), token blacklist superseded by [0012](0012-session-revocation-list.md))
- Date: 2026-10-19

## Context

rechnum stores invoices and tax-relevant data of organizations and their tax advisors. GDPR Art. 32 requires security measures appropriate to that risk and in line with the state of the art (Stand der Technik). We issue our own JWTs with Spring Security (no external identity provider); the tenant is taken from the token (ADR 0003). Redis is available for the access token blacklist and rate limiting.

Where the browser keeps the tokens was the main question. `localStorage` and `sessionStorage` are readable by any script on the page, so a single XSS lets an attacker steal a long-lived token and use it from anywhere. Invoices are untrusted input (supplier names, line items), which makes XSS a realistic threat. HttpOnly cookies are hidden from scripts but are sent automatically, which needs CSRF protection.

## Decision

- **Access token:** JWT, valid 15 minutes, carries a `jti` (unique token id). The Angular app keeps it in memory only and sends it as `Authorization: Bearer`. It is never written to `localStorage`, `sessionStorage` or a readable cookie.
- **Refresh token:** opaque random value, valid 14 days, sent as an `HttpOnly`, `Secure`, `SameSite=Strict` cookie restricted to the path `/api/auth/refresh`. Stored hashed in PostgreSQL.
- **Rotation:** every refresh issues a new refresh token and invalidates the old one. Reuse of an invalidated token revokes the whole session (reuse detection).
- **Logout:** the access token's `jti` is put on a Redis blacklist until the token expires; the refresh token is revoked.
- **Passwords:** 12 to 128 characters, no composition rules (NIST SP 800-63B), hashed with Argon2id.
- **Email verification:** required before the first login. Single-use token, stored hashed, valid 24 hours, with a resend option. Short expiry adds little here: the link only proves mailbox ownership, and whoever controls the mailbox can request a new one.
- **Password reset:** single-use token, stored hashed, valid 30 minutes. A reset revokes all sessions of the user.
- **Enumeration:** registration, login and reset responses do not reveal whether an email address exists.
- **Rate limiting:** Redis-based limits on login, registration, resend and password reset.
- **Signing:** HS256 with a single secret for now, behind Spring's `JwtEncoder`/`JwtDecoder` so the algorithm can change without touching callers.

The refresh cookie is strictly necessary for the service, so it needs no consent under TDDDG § 25.

## Deferred until go-live

These are required before the first production deployment and tracked in the `Go-live` milestone. They were deferred because nothing is deployed yet and each can be added without changing the decisions above:

- TOTP multi-factor authentication, mandatory for organization owners and tax advisors (#20). The login response is designed to allow an extra MFA step.
- Content Security Policy and security headers (#21). Until then, frontend code must stay CSP-compatible: no inline scripts, no `bypassSecurityTrust*`.
- Asymmetric JWT signing with key rotation and GCP Secret Manager (#22).
- Session management: list and revoke active sessions (#23).
- Login backoff and new login notifications (#24).
- Breached password check via Have I Been Pwned (#25).
- Authentication events in the audit log (#26).

## Consequences

- A stolen access token is useful for at most 15 minutes; the refresh token cannot be read by scripts.
- No CSRF protection is needed for API calls, because the access token is not a cookie. The refresh endpoint relies on `SameSite=Strict` and the restricted path.
- A page reload loses the access token; the app performs a silent refresh on startup.
- The future public API can use the same bearer token model.
- No storage protects against XSS completely: injected code can still act while the user is on the page. CSP (#21) is the second layer.
