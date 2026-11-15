# 0025. Permissions as an open set in the API

- Status: Accepted
- Date: 2026-11-15

## Context

The current organization comes with the user's permissions in it (ADR 0022), and the spec lists them as an enum. Adding a permission, as reading the audit log did (ADR 0024), adds a value to that enum. The API check in CI (ADR 0002) counts that as breaking, since a client written against the old list might not handle the new value. Every feature that adds a permission would fail the check, and passing it anyway would teach us to ignore it.

The frontend only asks whether a permission is in the list, so a value it does not know does not change what it does. A frontend still open in a browser while the backend is deployed keeps working with a new permission in the list.

## Decision

- **The list in the response is open.** The user's permissions are typed as plain strings, and clients ignore those they do not know. Adding a permission is then no breaking change for a frontend already open.
- **The permissions are still in the spec**, as a schema of their own (`Permission`) that the response does not reference, and the generated client has a type for them. The frontend asks for permissions only through that type, so there is no hand-written copy to keep in step: a permission the backend removes or renames fails the frontend's build in the same pull request, since the frontend is built whenever the spec changes. The API check no longer sees such a change; the build does.
- **Only this list.** Only the permissions in the response are opened. Where permissions are sent to the backend, such as mandate scopes later (ADR 0022), they stay a closed enum, since the backend refuses values it does not know. Roles stay a closed enum too: a new role needs the frontend to know it anyway, to name it and offer it. The API check itself is not loosened.

## Consequences

- Switching the list from an enum to plain strings is reported by the API check once, as the enum constraint going away. Branch protection then keeps the pull request from being merged; the user merges it with a bypass of the ruleset granted for that one pull request and taken back afterwards.
- New permissions pass the API check, and the frontend gets them in its type with the next generated client.
- A frontend already open when a permission is removed keeps asking for it and hides what it guarded: it fails closed, and the backend checks every request anyway (ADR 0022).
- Another response list that only grows and is only asked about can be made open the same way, with its own decision.
