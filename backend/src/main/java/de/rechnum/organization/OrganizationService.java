package de.rechnum.organization;

import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class OrganizationService {

    private final OrganizationRepository organizations;
    private final MembershipRepository memberships;

    OrganizationService(OrganizationRepository organizations, MembershipRepository memberships) {
        this.organizations = organizations;
        this.memberships = memberships;
    }

    /** Creates a company and makes its creator the owner, so every organization has an owner from the start. */
    @Transactional
    UserOrganization create(UUID userId, String name) {
        var organization = organizations.save(new Organization(name.strip(), OrganizationType.COMPANY));
        memberships.save(new Membership(organization.getId(), userId, Role.OWNER));
        return new UserOrganization(organization.getId(), organization.getName(), Role.OWNER);
    }

    @Transactional(readOnly = true)
    List<UserOrganization> organizationsOf(UUID userId) {
        return memberships.findOrganizationsOfUser(userId);
    }
}
