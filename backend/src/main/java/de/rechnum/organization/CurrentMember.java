package de.rechnum.organization;

import java.util.Collection;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * The member a request acts as, for the other modules: the organization selected in the access token and the member's
 * role there, loaded with the request's permission check (ADR 0019, ADR 0022).
 */
@Component
public class CurrentMember {

    private final CurrentOrganization organization;
    private final MembershipRepository memberships;

    CurrentMember(CurrentOrganization organization, MembershipRepository memberships) {
        this.organization = organization;
        this.memberships = memberships;
    }

    public UUID organizationId() {
        return organization.get().id();
    }

    /** Which of these users are members of the organization now, so others may still see how to reach them. */
    public Set<UUID> membersAmong(Collection<UUID> userIds) {
        return userIds.isEmpty() ? Set.of() : memberships.findMemberIds(organizationId(), userIds);
    }

    /** As the audit log records it ({@code OWNER}, {@code ADMIN}, ...). */
    public String role() {
        return organization.get().role().name();
    }
}
