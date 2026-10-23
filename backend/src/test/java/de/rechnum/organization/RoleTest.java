package de.rechnum.organization;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

// The table of ADR 0022.
class RoleTest {

    @Test
    void viewersOnlySeeTheOrganization() {
        assertThat(Role.VIEWER.permissions()).containsExactly(Permission.VIEW_ORGANIZATION);
    }

    @Test
    void accountantsHaveTheViewersPermissions() {
        assertThat(Role.ACCOUNTANT.permissions()).containsExactly(Permission.VIEW_ORGANIZATION);
    }

    @Test
    void adminsManageTheOrganizationAndItsMembers() {
        assertThat(Role.ADMIN.permissions())
                .containsExactly(
                        Permission.VIEW_ORGANIZATION, Permission.UPDATE_ORGANIZATION, Permission.MANAGE_MEMBERS);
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
