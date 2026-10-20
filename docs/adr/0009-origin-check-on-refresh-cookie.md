# 0009. Origin check on endpoints that use the refresh cookie

- Status: Accepted
- Date: 2026-10-20

## Context

ADR 0006 keeps the refresh token in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie and states that the refresh endpoint needs no further CSRF protection. The rest of the API is not exposed to CSRF, because the access token is sent as an `Authorization` header that another site cannot set.

The refresh cookie is different: the browser attaches it automatically, no matter which page started the request. `SameSite=Strict` stops most cross-site requests, but leaves two gaps:

- **Same-site is not same-origin.** All subdomains of `rechnum.de` count as the same site. A taken-over or XSS-vulnerable subdomain (a marketing site, a docs page, a forgotten preview deployment) can send requests that carry the cookie.
- **Single point of failure.** If the cookie attributes are ever weakened, for example to `Lax` or `None` for an embedding or cross-domain setup, nothing else protects these endpoints.

The impact is limited: an attacker cannot read the response, so the new tokens do not leak. They can still force a logout, or trigger a refresh that rotates the token behind the user's back and may set off reuse detection (ADR 0006), which revokes the session. GDPR Art. 32 asks for measures in line with the state of the art; verifying the `Origin` header is the standard defense-in-depth measure for cookie-authenticated requests (OWASP CSRF Prevention Cheat Sheet, "Verifying Origin with Standard Headers").

## Decision

- Every endpoint that reads the refresh cookie (refresh, and logout if it uses the cookie) accepts only `POST` requests and checks the `Origin` header.
- The request is allowed only if `Origin` exactly matches the configured `rechnum.frontend-url` (scheme, host and port). Otherwise the backend responds with `403` before the cookie is read.
- A missing `Origin` header, or `Origin: null`, is rejected. Browsers send `Origin` on every `POST`, so a missing header means the request did not come from our frontend in a browser. There is no fallback to `Referer`.
- The check covers only these endpoints. Endpoints authenticated by the bearer token stay without CSRF checks, as decided in ADR 0006.

## Consequences

- A request from a sibling subdomain or another site cannot use the refresh cookie, even if `SameSite` is bypassed or weakened.
- The allowed origin comes from `rechnum.frontend-url`, which must therefore match the URL users actually open (including the port in local development).
- Non-browser clients (curl, Postman) must set `Origin` to call these endpoints. This is no weakness: they have no access to a user's cookie.
- Serving the frontend from more than one origin would require turning the setting into a list.
