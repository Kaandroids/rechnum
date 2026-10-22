package de.rechnum.organization;

import de.rechnum.identity.OrganizationAccess;
import java.util.UUID;
import org.springframework.stereotype.Component;

// Members may act in their organization; advisors will reach clients through mandates (ADR 0021).
@Component
class MembershipAccess implements OrganizationAccess {

    private final MembershipRepository memberships;

    MembershipAccess(MembershipRepository memberships) {
        this.memberships = memberships;
    }

    @Override
    public boolean isGranted(UUID userId, UUID organizationId) {
        return memberships.findOrganizationOfUser(userId, organizationId).isPresent();
    }
}
