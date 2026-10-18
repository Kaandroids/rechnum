# 0001. Modular monolith

- Status: Accepted
- Date: 2026-10-18

## Context

rechnum is a new invoice analysis platform built by a very small team. Requirements will change often in the early phase. Microservices would add operational cost (deployments, network calls, distributed transactions, observability) before we know where the real boundaries are.

## Decision

- The backend is a single Spring Boot application (a modular monolith).
- Code is organized package-by-feature under `de.rechnum.<module>` (e.g. `de.rechnum.invoice`), not by technical layer.
- Modules talk to each other only through their public API (or application events), never through another module's repositories or internal classes.
- Module boundaries will be verified by tests (Spring Modulith).

## Consequences

- One deployable unit, one database, simple local setup and deployment (Cloud Run).
- Clean module boundaries keep the option to extract a module into its own service later.
- Boundary rules must be enforced continuously; otherwise the monolith degrades into tightly coupled code.
