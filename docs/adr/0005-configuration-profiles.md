# 0005. Configuration profiles and environments

- Status: Accepted
- Date: 2026-10-18

## Context

The same application runs on developer machines and, later, on GCP (staging and production). Database URLs, credentials, logging and developer tooling differ per environment. Mistakes here are expensive: a local setting in production (e.g. Swagger UI enabled) or a developer machine connected to a production database.

## Decision

- Build once, deploy many: one Docker image is promoted unchanged through the environments. Environment differences come from environment variables, not from the image.
- Profiles describe behavior, not environments. For now there is only one profile: `local`.
- `application.yml` holds shared settings and production-safe defaults. Connection settings have no defaults (deployments set e.g. `SPRING_DATASOURCE_URL`), so a misconfigured deployment fails to start.
- `application-local.yml` adds developer conveniences only (local database, Swagger UI, debug logging). It is activated with `SPRING_PROFILES_ACTIVE=local`.
- Tests need no profile: Testcontainers provides PostgreSQL and Redis via `@ServiceConnection`.
- Secrets are never stored in the repository. In GCP they come from Secret Manager as environment variables.
- The Angular frontend calls the API through a relative path (`/api`). Locally the Angular dev proxy forwards it to the backend, so the frontend has no environment-specific build.
- Local infrastructure (PostgreSQL, Redis) runs with Docker Compose, started automatically by Spring Boot's Docker Compose support.

## Consequences

- Forgetting to set a profile results in production behavior, which is the safe direction.
- Staging and production will use the same configuration and differ only in environment variables, so staging is a real rehearsal for production. Both will be added when we deploy.
- Developers need Docker running locally.
