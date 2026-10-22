package de.rechnum.organization;

import de.rechnum.identity.AccessTokenClaims;
import de.rechnum.identity.OrganizationAccessDeniedException;
import org.jspecify.annotations.Nullable;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.stereotype.Component;
import org.springframework.web.context.annotation.RequestScope;

/**
 * The organization the current request acts in: the one selected in the access token, as long as the user is still a
 * member. The membership is loaded once per request, never longer, so removing a member or changing a role takes effect
 * with their next request (ADR 0019).
 */
@Component
@RequestScope
class CurrentOrganization {

    private final MembershipRepository memberships;
    private @Nullable UserOrganization organization;

    CurrentOrganization(MembershipRepository memberships) {
        this.memberships = memberships;
    }

    UserOrganization get() {
        if (organization == null) {
            organization = load();
        }
        return organization;
    }

    private UserOrganization load() {
        if (!(SecurityContextHolder.getContext().getAuthentication()
                instanceof JwtAuthenticationToken authentication)) {
            throw new IllegalStateException("Only authenticated requests act in an organization");
        }
        var accessToken = authentication.getToken();
        var organizationId =
                AccessTokenClaims.organizationId(accessToken).orElseThrow(NoOrganizationSelectedException::new);
        return memberships
                .findOrganizationOfUser(AccessTokenClaims.userId(accessToken), organizationId)
                .orElseThrow(OrganizationAccessDeniedException::new);
    }
}
