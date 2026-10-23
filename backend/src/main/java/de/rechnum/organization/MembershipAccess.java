package de.rechnum.organization;

import de.rechnum.identity.OrganizationAccess;
import de.rechnum.tenancy.RowLevelSecurity;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

// Members may act in their organization; advisors will reach clients through mandates (ADR 0021).
@Component
class MembershipAccess implements OrganizationAccess {

    private final MembershipRepository memberships;
    private final RowLevelSecurity rowLevelSecurity;

    MembershipAccess(MembershipRepository memberships, RowLevelSecurity rowLevelSecurity) {
        this.memberships = memberships;
        this.rowLevelSecurity = rowLevelSecurity;
    }

    // A refresh has no access token, so the user is set for row-level security here.
    @Override
    @Transactional(readOnly = true)
    public boolean isGranted(UUID userId, UUID organizationId) {
        return rowLevelSecurity.asUser(
                userId,
                () -> memberships.findOrganizationOfUser(userId, organizationId).isPresent());
    }
}
