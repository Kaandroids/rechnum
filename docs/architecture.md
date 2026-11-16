# Architecture

rechnum checks the invoices of its customers' organizations and keeps them as their archive (ADR 0016). Not deployed yet; the target is Google Cloud.

## Context

```mermaid
flowchart LR
    user["Customer users<br/>(members of organizations)"]
    rechnum["rechnum"]
    mail["Mail server (SMTP)<br/>Mailpit locally"]
    user -- "browser, HTTPS" --> rechnum
    rechnum -- "links (registration, reset, invitation)<br/>and notices" --> mail
    mail -- "email" --> user
```

## Containers

```mermaid
flowchart LR
    browser["Frontend<br/>Angular, in the browser"]
    subgraph gcp["Google Cloud (planned)"]
        api["Backend<br/>Spring Boot, Cloud Run"]
        db[("PostgreSQL<br/>data, audit log")]
        redis[("Redis<br/>rate limits, revoked sessions")]
    end
    mail["Mail server (SMTP)"]
    browser -- "/api, JSON (audit log export: CSV)<br/>access token in the header,<br/>refresh token in a cookie" --> api
    api -- "JDBC as rechnum_app,<br/>row-level security per tenant" --> db
    api --> redis
    api --> mail
```

- **Frontend:** a single-page app without server rendering. It calls the backend only through relative `/api` URLs (ADR 0005) with a client generated from the API spec (ADR 0002). It keeps the access token in memory only (ADR 0006). In mock mode (`npm run start:mock`, ADR 0032) it runs without the backend on its own host, `127.0.0.1:4300`, against fake answers that Mock Service Worker gives in the browser; that is how new screens are agreed, and no other build contains it.
- **Backend:** one deployable unit made of modules (`identity`, `organization`, `audit`, `tenancy`, `ratelimit`, `mail`) that use each other only through their public API (ADR 0001).
- **PostgreSQL:** one shared schema. Each organization is a tenant; its rows carry `tenant_id` and row-level security admits only the tenant in the access token (ADR 0003, 0019, 0020). Every change to an organization's data writes a hash-chained audit entry in the same transaction (ADR 0004, 0016, 0018).
- **Redis:** counters of the rate limits on the public endpoints, on sending invitations and on checking and exporting the audit log, per member and per organization (ADR 0013, 0015, 0027, 0028), and the list of revoked sessions that every authenticated request checks (ADR 0012). Its availability is the API's availability.
- **Secrets** come from Secret Manager as environment variables, never from the repository (ADR 0005).
