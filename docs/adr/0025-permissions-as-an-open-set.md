# 0025. Permissions as an open set in the API

- Status: Superseded by [0026](0026-permissions-from-their-own-schema.md)
- Date: 2026-11-15

## Context

The current organization comes with the user's permissions in it (ADR 0022), and the spec lists them as an enum. Adding a permission, as reading the audit log did (ADR 0024), adds a value to that enum. The API check in CI (ADR 0002) counts that as breaking, since a client written against the old list might not handle the new value. Every feature that adds a permission would fail the check, and passing it anyway would teach us to ignore it.

The frontend only asks whether a permission is in the list, so a value it does not know does not change what it does. A frontend still open in a browser while the backend is deployed keeps working with a new permission in the list.

## Decision

- **The list of permissions is open.** The spec marks it with `x-extensible-enum` instead of `enum`: it names the permissions there are today, and clients ignore those they do not know. Adding a permission is then no breaking change; removing or renaming one still is, and the API check still catches it.
- **The frontend keeps its own type** for the permissions it asks about, since the generated client types an open set as plain strings. A typo in a permission's name stays a compile error.
- **Roles stay a closed enum.** A new role needs the frontend to know it anyway, to name it and offer it; that is a breaking change the check should report.
- **Only for this list.** The API check is not loosened: other enums in responses stay closed, and adding a value to them is still reported.

## Consequences

- Switching the list from `enum` to `x-extensible-enum` is reported by the API check once, as the enum constraint going away; that one change is merged knowingly.
- New permissions pass the API check. The frontend's type has to be extended for a permission it asks about, which the compiler enforces where the permission is used.
- Another response list that only grows and is only asked about can be made open the same way, with its own decision.
