# Backend

- Build and test: `./mvnw verify` (needs Docker for Testcontainers). Fails on unformatted code and below 90 % coverage of the whole run (ADR 0037), so a run of some tests (`-Dtest=…`) fails on it too.
- Format: `./mvnw spotless:apply` (palantir-java-format).
- API changes: regenerate the committed spec with `./mvnw test -Dtest=OpenApiSpecTest -Dopenapi.update=true` (ADR 0002). Swagger UI runs locally at `localhost:8080/swagger-ui.html`.
- Analysis steps: each step declares what it is (`StepDescription`), and `docs/flows/analysis.md` is generated from that. After changing a step, regenerate it with `./mvnw test -Dtest=AnalysisDiagramTest -Danalysis.diagram.update=true` (ADR 0039).
- The model: steps ask it only through `ModelCalls`, which records every call; only `GeminiModel` knows Google's SDK. Tests and local runs use `RecordedModel` (answers under `src/main/resources/analysis/recorded/`); CI never calls Google. To ask the real model once by hand: `RECHNUM_GEMINI_SMOKE=<project> ./mvnw test -Dtest=GeminiSmokeTest` with your own login (`gcloud auth application-default login`). Only sample documents go to Google until the contract allows more (ADR 0038, #360).
- Run locally: `SPRING_PROFILES_ACTIVE=local ./mvnw spring-boot:run` from this directory.
- Package-by-feature under `de.rechnum.<module>`; modules only use each other's public API (ADR 0001).
- Every tenant-owned table has `tenant_id`, its entity a Hibernate `@TenantId` and its migration row-level security policies that check the tenant (ADR 0003, ADR 0020); `TenantIsolationTest` fails otherwise. The only exception are tables read across tenants, like memberships before an organization is selected or invitations read through their emailed link (`RowLevelSecurity.asLinkHolder`): they have no `@TenantId`, row-level security alone isolates them, and the test lists them. Both layers take the tenant from the access token; work in another tenant goes through `RowLevelSecurity`.
- Every endpoint declares `@RequiresPermission` or `@WithoutOrganization` (ADR 0022); endpoints live under `/api`. The application does not start otherwise (`EndpointDeclarations`). Code checks permissions, never roles; `Role` alone maps roles to permissions.
- Every change to an organization's data publishes an `AuditEvent` inside its transaction, after the change succeeded (ADR 0016); the entry is written in the same transaction. The database chains and guards the entries: never write `audit_log` directly.
- Tests set up and check rows across tenants with `Superuser`, which bypasses row-level security; the application's `JdbcClient` sees only the current tenant.
- Schema changes only through Flyway migrations in `src/main/resources/db/migration`; never edit an applied migration.
- Migrations run as `rechnum_owner`, the application connects as `rechnum_app` (ADR 0020). A migration that adds a table also grants `rechnum_app` only the privileges it needs; append-only tables get no `update` or `delete`.
- Logs: JSON lines for Cloud Logging outside the `local` profile, with the request id (`requestId`, `X-Request-Id` header) of the request that wrote them. No personal data in log lines: log references (ids), not email addresses (GDPR).
- `application.yml` keeps production-safe defaults; local conveniences go in `application-local.yml` (ADR 0005). No secrets in config files.
- Money is `BigDecimal`, never `double`. DTOs are Java records; entities do not leave the module.
