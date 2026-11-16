# 0022. Permissions by organization role

- Status: Accepted (reading the audit log added by [0024](0024-reading-the-audit-log.md), open set in the API by [0026](0026-permissions-from-their-own-schema.md), documents added by [0031](0031-taking-documents-in-by-upload.md))
- Date: 2026-10-23

## Context

A user's role in an organization belongs to the membership (ADR 0007): `OWNER`, `ADMIN`, `ACCOUNTANT` or `VIEWER`. ADR 0021 left open which permissions a mandate scope can grant an advisor firm, to be decided with the permission model. Endpoints so far only check that the user is a member of the selected organization (ADR 0019). As soon as members can be invited and removed, and invoices are processed, each endpoint has to know who may do what, and a forgotten check must not leave an endpoint open.

## Decision

- **Permissions, not roles, are checked.** Code asks whether the current user has a permission, such as managing members, never which role they have. Permissions are a fixed list in code; there are no custom roles.
- **Roles are hierarchical.** Each role has all permissions of the role below it: `VIEWER` ⊂ `ACCOUNTANT` ⊂ `ADMIN` ⊂ `OWNER`.

  | Permission | VIEWER | ACCOUNTANT | ADMIN | OWNER |
  |---|---|---|---|---|
  | See the organization and its members | ✓ | ✓ | ✓ | ✓ |
  | See documents and their files (0031) | ✓ | ✓ | ✓ | ✓ |
  | Upload, discard, restore and keep documents (0031) | | ✓ | ✓ | ✓ |
  | Work with invoices (added with invoices) | | ✓ | ✓ | ✓ |
  | Change the organization's details | | | ✓ | ✓ |
  | Invite members, change their roles, remove them | | | ✓ | ✓ |
  | Read the audit log (0024) | | | ✓ | ✓ |
  | Delete documents from the trash for good (0031) | | | ✓ | ✓ |
  | Make or remove owners; later billing and deleting the organization | | | | ✓ |

- **Rules beyond the table** belong to the action, not to the table: nobody grants a role above their own, an `ADMIN` cannot change or remove an `OWNER`, and the last owner cannot be removed (#115).
- **Deny by default.** Every endpoint either declares the permission it needs or is marked as not acting in an organization (sign-in, listing and creating organizations). A test fails for an endpoint with neither. The check runs on every request with the membership loaded for it (ADR 0019), so a role change takes effect with the next request.
- **Mandate scopes.** A scope is a set of the same permissions. An advisor's permissions in a client organization are their role's permissions in the firm intersected with the scope (ADR 0021). Scopes can only contain permissions on the client's data, never on the organization itself or its members: advisors are not members of their clients.
- **The frontend gets the permissions.** The current organization is returned with the user's permissions in it. The frontend hides what is not allowed but never decides access; the backend checks every request.

## Consequences

- New features add their permissions to the list and declare them on their endpoints; the table above has to be kept in step with the code.
- The frontend does not need to know the role hierarchy.
- Custom roles or per-user permissions would need a new decision; the fixed list keeps the checks and the tests simple.
