# 0015. Rate limit keys and a cap on concurrent password hashing

- Status: Accepted
- Date: 2026-10-21

## Context

ADR 0013 limits the auth endpoints per IP address and per email, keyed by the SHA-256 hash of the address or email. A review found three gaps:

- An IPv6 client usually controls a whole /64 network, 2^64 addresses. Rotating the source address gives every request a fresh per-IP bucket, so the per-IP limits do not hold for IPv6 (#66).
- Every Argon2 hash takes 19 MiB of memory (ADR 0006). Nothing bounds how many run at once, so requests that get past the limits (rotating IPv6 addresses, or many clients) can exhaust an instance's memory (#66).
- A plain SHA-256 of an IPv4 address is reversible: there are only 2^32 addresses. Emails can be recovered with a dictionary. The hashing in ADR 0013 therefore protects little (#72).

## Decision

- **IPv6 by /64.** Per-IP limits key IPv6 clients by their /64 prefix, the smallest network a provider assigns to a customer. IPv4 clients, and IPv4 addresses mapped into IPv6, stay keyed by the full address.
- **Keyed hashes.** Rate limit keys are HMAC-SHA256 with a server-side secret (`rechnum.rate-limit.key`, Base64, at least 256 bits). Like the JWT secret it has no default outside the local profile (ADR 0005). Changing the secret resets all buckets, which is acceptable.
- **Cap on password hashing.** At most as many password hashes run at once per instance as the instance has processors: Argon2 runs with parallelism 1 and is CPU-bound, so more hashes in parallel only add memory. A request waits up to five seconds for its turn and otherwise gets `503` with `Retry-After`. Login, registration and password reset all go through the cap.

## Consequences

- The per-IP limits now hold for IPv6. A /64 shared by several customers is rare; if it happens, they share a bucket, like an office behind one IPv4 address.
- Memory used by password hashing per instance is bounded by the processor count times 19 MiB.
- Under a burst of logins, some users wait or get `503` instead of the instance running out of memory.
- Deployments must provide one more secret.
