# Backend

- Build and test: `./mvnw verify` (needs Docker for Testcontainers). Fails on unformatted code.
- Format: `./mvnw spotless:apply` (palantir-java-format).
- API changes: regenerate the committed spec with `./mvnw test -Dtest=OpenApiSpecTest -Dopenapi.update=true` (ADR 0002). Swagger UI runs locally at `localhost:8080/swagger-ui.html`.
- Run locally: `SPRING_PROFILES_ACTIVE=local ./mvnw spring-boot:run` from this directory.
- Package-by-feature under `de.rechnum.<module>`; modules only use each other's public API (ADR 0001).
- Every tenant-owned table has `tenant_id`; isolation via Hibernate `@TenantId` + PostgreSQL RLS (ADR 0003).
- Schema changes only through Flyway migrations in `src/main/resources/db/migration`; never edit an applied migration.
- `application.yml` keeps production-safe defaults; local conveniences go in `application-local.yml` (ADR 0005). No secrets in config files.
- Money is `BigDecimal`, never `double`. DTOs are Java records; entities do not leave the module.
