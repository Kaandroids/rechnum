# 0002. Code-first OpenAPI with generated frontend client

- Status: Accepted (permissions typed from their own schema, outside the API check, by [0026](0026-permissions-from-their-own-schema.md); drafts for the mock mode by [0032](0032-agreeing-screens-in-a-mock-mode.md))
- Date: 2026-10-18

## Context

The Angular frontend and the Spring backend exchange JSON. Hand-written TypeScript types drift from the Java DTOs, and mismatches only show up at runtime. The same team owns both sides of the internal API.

## Decision

- The backend is the source of truth: springdoc generates the OpenAPI spec from controllers and DTOs (code-first).
- The generated `openapi.yaml` is committed to the repository, so every API change is visible in review.
- The Angular API client (types and services) is generated from the spec and never edited by hand.
- CI checks the spec for breaking changes (e.g. with oasdiff).
- A future public/external API (e.g. for ERP integrations) will be designed contract-first.

## Consequences

- Backend changes that break the frontend fail at compile time, not in production.
- Swagger UI provides live API documentation for development.
- API design can leak implementation details; reviewers must read the spec diff, not only the Java code.
