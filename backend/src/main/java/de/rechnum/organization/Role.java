package de.rechnum.organization;

import java.util.Collections;
import java.util.EnumSet;
import java.util.Set;

/** The role of a member in an organization. It belongs to the membership, never to the user (ADR 0007). */
enum Role {
    OWNER,
    ADMIN,
    ACCOUNTANT,
    VIEWER;

    /** Each role has the permissions of the role below it and its own (ADR 0022). */
    Set<Permission> permissions() {
        return switch (this) {
            case VIEWER -> Collections.unmodifiableSet(EnumSet.of(Permission.VIEW_ORGANIZATION));
            // Invoices add the permissions of accountants.
            case ACCOUNTANT -> VIEWER.permissions();
            case ADMIN -> with(ACCOUNTANT, Permission.UPDATE_ORGANIZATION, Permission.MANAGE_MEMBERS);
            case OWNER -> with(ADMIN, Permission.MANAGE_OWNERS);
        };
    }

    private static Set<Permission> with(Role below, Permission first, Permission... rest) {
        var permissions = EnumSet.copyOf(below.permissions());
        permissions.add(first);
        permissions.addAll(Set.of(rest));
        return Collections.unmodifiableSet(permissions);
    }
}
