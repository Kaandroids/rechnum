# 0026. Permissions typed from their own schema

- Status: Accepted
- Date: 2026-11-15

## Context

ADR 0025 opened the list of the user's permissions in the API with `x-extensible-enum`, so that adding a permission no longer fails the API check (ADR 0002), and gave the frontend a hand-written type for the permissions it asks about. Trying it out showed two gaps: the API check no longer reports a permission that is removed or renamed either, and the hand-written type is a copy of the backend's list that nothing keeps in step, so a renamed permission would not be noticed anywhere.

## Decision

- **The list in the response is plain strings.** Clients ignore permissions they do not know, so adding one is no breaking change for a frontend already open in a browser.
- **The permissions stay in the spec as a schema of their own** (`Permission`), which the response does not reference. springdoc drops schemas nothing references, so an `OpenApiCustomizer` adds it after that; the committed spec, which a test compares with the generated one, shows it is there.
- **The frontend asks only through the generated type**, with `Organizations.can(permission)`. A permission it asks for that the backend removes or renames fails the frontend's build in the same pull request, since the frontend is built whenever the spec changes. There is no hand-written copy.
- **Only this list.** Where permissions are sent to the backend, such as mandate scopes later (ADR 0022), they stay a closed enum, since the backend refuses values it does not know. Roles stay a closed enum too: a new role needs the frontend to know it anyway, to name it and offer it. The API check is not loosened.

## Consequences

- A removed permission that the frontend never asks for goes unreported: neither the API check nor the build sees it. That is acceptable while the frontend is the API's only client (ADR 0002); a public API is designed contract-first anyway.
- A check written as `permissions.includes('…')` instead of through `can` compiles with any string. Reviews keep checks on `can`.
- Switching the list from an enum to plain strings is reported by the API check once, as the enum constraint going away, and branch protection keeps that pull request from being merged. The user merges it with a bypass of the ruleset granted for that one pull request and taken back afterwards, and only once every other job of the pull request has passed: the bypass skips all of them.
- New permissions pass the API check, and the frontend gets them in its type with the next generated client.
- A frontend already open when a permission is removed keeps asking for it and hides what it guarded: it fails closed, and the backend checks every request anyway (ADR 0022).
