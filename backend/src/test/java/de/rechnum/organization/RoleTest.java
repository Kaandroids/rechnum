package de.rechnum.organization;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

// The table of ADR 0022.
class RoleTest {

    @Test
    void viewersOnlySeeTheOrganizationAndItsDocuments() {
        assertThat(Role.VIEWER.permissions())
                .containsExactlyInAnyOrder(Permission.VIEW_ORGANIZATION, Permission.VIEW_DOCUMENTS);
    }

    @Test
    void accountantsAlsoWorkWithDocuments() {
        assertThat(Role.ACCOUNTANT.permissions())
                .containsExactlyInAnyOrder(
                        Permission.VIEW_ORGANIZATION, Permission.VIEW_DOCUMENTS, Permission.EDIT_DOCUMENTS);
    }

    @Test
    void adminsManageTheOrganizationAndItsMembersReadItsLogAndDeleteFromTheTrash() {
        assertThat(Role.ADMIN.permissions())
                .containsExactlyInAnyOrder(
                        Permission.VIEW_ORGANIZATION,
                        Permission.VIEW_DOCUMENTS,
                        Permission.EDIT_DOCUMENTS,
                        Permission.UPDATE_ORGANIZATION,
                        Permission.MANAGE_MEMBERS,
                        Permission.VIEW_AUDIT_LOG,
                        Permission.DELETE_DOCUMENTS);
    }

    @Test
    void ownersHaveEveryPermission() {
        assertThat(Role.OWNER.permissions()).containsExactly(Permission.values());
    }

    @Test
    void eachRoleHasThePermissionsOfTheRoleBelow() {
        assertThat(Role.ACCOUNTANT.permissions()).containsAll(Role.VIEWER.permissions());
        assertThat(Role.ADMIN.permissions()).containsAll(Role.ACCOUNTANT.permissions());
        assertThat(Role.OWNER.permissions()).containsAll(Role.ADMIN.permissions());
    }
}
