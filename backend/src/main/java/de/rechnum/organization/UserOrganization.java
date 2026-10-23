package de.rechnum.organization;

import java.util.Set;
import java.util.UUID;

/**
 * An organization as one of its members sees it, with the member's role and permissions there. The frontend hides what
 * the permissions do not allow; the backend checks them on every request (ADR 0022).
 */
record UserOrganization(UUID id, String name, Role role, Set<Permission> permissions) {

    UserOrganization(UUID id, String name, Role role) {
        this(id, name, role, role.permissions());
    }
}
