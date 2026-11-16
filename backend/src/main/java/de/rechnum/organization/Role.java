package de.rechnum.organization;

import java.util.Collections;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.Map;
import java.util.Set;

/** The role of a member in an organization. It belongs to the membership, never to the user (ADR 0007). */
enum Role {
    OWNER,
    ADMIN,
    ACCOUNTANT,
    VIEWER;

    private static final Map<Role, Set<Permission>> PERMISSIONS = permissionsByRole();

    Set<Permission> permissions() {
        return PERMISSIONS.get(this);
    }

    // Each role has the permissions of the role below it and its own (ADR 0022).
    private static Map<Role, Set<Permission>> permissionsByRole() {
        var viewer = EnumSet.of(Permission.VIEW_ORGANIZATION, Permission.VIEW_DOCUMENTS);
        var accountant = EnumSet.copyOf(viewer);
        accountant.add(Permission.EDIT_DOCUMENTS);
        var admin = EnumSet.copyOf(accountant);
        Collections.addAll(
                admin,
                Permission.UPDATE_ORGANIZATION,
                Permission.MANAGE_MEMBERS,
                Permission.VIEW_AUDIT_LOG,
                Permission.DELETE_DOCUMENTS);
        var owner = EnumSet.copyOf(admin);
        owner.add(Permission.MANAGE_OWNERS);

        var permissions = new EnumMap<Role, Set<Permission>>(Role.class);
        permissions.put(VIEWER, Collections.unmodifiableSet(viewer));
        permissions.put(ACCOUNTANT, Collections.unmodifiableSet(accountant));
        permissions.put(ADMIN, Collections.unmodifiableSet(admin));
        permissions.put(OWNER, Collections.unmodifiableSet(owner));
        return Collections.unmodifiableMap(permissions);
    }
}
