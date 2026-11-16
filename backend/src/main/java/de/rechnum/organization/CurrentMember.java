package de.rechnum.organization;

import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * The member a request acts as, for the other modules: the organization selected in the access token and the member's
 * role there, loaded with the request's permission check (ADR 0019, ADR 0022).
 */
@Component
public class CurrentMember {

    private final CurrentOrganization organization;

    CurrentMember(CurrentOrganization organization) {
        this.organization = organization;
    }

    public UUID organizationId() {
        return organization.get().id();
    }

    /** As the audit log records it ({@code OWNER}, {@code ADMIN}, ...). */
    public String role() {
        return organization.get().role().name();
    }
}
