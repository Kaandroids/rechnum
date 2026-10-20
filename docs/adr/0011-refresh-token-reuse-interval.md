# 0011. Reuse interval for refresh tokens

- Status: Accepted
- Date: 2026-10-20

## Context

ADR 0010 revokes a session whenever a refresh token is presented a second time. Legitimate clients do this too: all tabs of a browser share the refresh cookie, so when several tabs start at once (browser restart, page reload), each sends the same refresh token. The first request rotates it, the others would be treated as reuse and log the user out, although nothing was stolen.

## Decision

- A refresh token presented again within **30 seconds** after it was used is rejected with `401`, but the session stays active. The browser already holds the new cookie from the first response, so the client simply retries.
- A refresh token presented again later than that is treated as reuse and revokes the session, as decided in ADR 0010.
- Concurrent refreshes with the same token are serialized by a row lock, so exactly one of them rotates the token.
- The interval is a named constant in code, like the session timeouts.
- The frontend additionally runs at most one refresh at a time across tabs (#18), so the interval is a safety net, not the normal path.

## Consequences

- Multiple tabs and quick reloads do not log users out.
- An attacker who replays a stolen token within 30 seconds of its legitimate use gets no tokens, but does not trigger revocation either. Once the legitimate client rotates again, the attacker's copy is only one more old token; any later replay still revokes the session.
