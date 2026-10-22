package de.rechnum.organization;

import de.rechnum.tenancy.RowLevelSecurity;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class OrganizationService {

    private final OrganizationRepository organizations;
    private final MembershipRepository memberships;
    private final RowLevelSecurity rowLevelSecurity;

    OrganizationService(
            OrganizationRepository organizations, MembershipRepository memberships, RowLevelSecurity rowLevelSecurity) {
        this.organizations = organizations;
        this.memberships = memberships;
        this.rowLevelSecurity = rowLevelSecurity;
    }

    /** Creates a company and makes its creator the owner, so every organization has an owner from the start. */
    @Transactional
    UserOrganization create(UUID userId, String name) {
        var organization = organizations.save(new Organization(name.strip(), OrganizationType.COMPANY));
        // The id is generated on save, the rows are written on commit, so both are written in the new organization.
        rowLevelSecurity.actInTenant(organization.getId());
        memberships.save(new Membership(organization.getId(), userId, Role.OWNER));
        return new UserOrganization(organization.getId(), organization.getName(), Role.OWNER);
    }

    @Transactional(readOnly = true)
    List<UserOrganization> organizationsOf(UUID userId) {
        return memberships.findOrganizationsOfUser(userId);
    }
}
