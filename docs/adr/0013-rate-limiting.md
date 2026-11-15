# 0013. Rate limiting of public auth endpoints

- Status: Accepted, keys refined by 0015, limits of the audit log check in 0027
- Date: 2026-10-20

## Context

The auth endpoints are public. Without limits they allow password guessing and credential stuffing, and the endpoints that send emails can be abused to flood someone's mailbox. Cloud Run scales to several instances, so in-memory counters would not hold; the limit has to be shared through Redis.

## Decision

- **Two layers.** Coarse per-IP limits also go to Cloud Armor at the load balancer before go-live (#46). The application enforces its own limits, including the ones that need the request body, such as per-email limits.
- **Bucket4j** with Redis (Lettuce): the most widely used rate limiting library for Java. It implements the token bucket algorithm, which allows no bursts at window boundaries, and handles atomic updates in Redis. A hand-written counter would leave these details to us in security-critical code.
- **Limits:**

  | Endpoint | Per IP | Per email |
  |---|---|---|
  | `login` | 50 per 15 minutes | — |
  | `register` | 10 per hour | 3 per hour |
  | `request-password-reset` | 10 per hour | 3 per hour |
  | `complete-registration`, `reset-password` | 20 per hour | — |
  | `refresh` | 300 per 15 minutes | — |

  Per-IP limits on login and refresh are generous because an office of a tax firm shares one IP. Login has no per-email limit: anyone could lock a user out by failing logins with their address. Protection per account comes as increasing delays (#24).
- Exceeding a limit returns `429` with a `Retry-After` header.
- **Keys are hashed.** IP addresses and emails are personal data (GDPR Art. 4(1)); Redis only sees SHA-256 hashes, and entries expire once the bucket is full again.
- **Fail closed**, as in ADR 0012: if Redis is unreachable, the limited endpoints answer `503`.
- The limits are constants in code, like the session timeouts, so a deployment cannot loosen them without a reviewed change.

## Consequences

- Rate limiting is its own module (`de.rechnum.ratelimit`), so other modules can limit their endpoints later.
- Behind the load balancer, the client IP must be taken from `X-Forwarded-For` (#47); until then every request on Cloud Run would share one bucket.
- Bucket4j needs its own Lettuce connection next to Spring Data Redis; both use the same Redis settings.
