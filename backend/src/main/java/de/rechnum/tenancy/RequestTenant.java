package de.rechnum.tenancy;

import de.rechnum.identity.AccessTokenClaims;
import java.util.Optional;
import java.util.UUID;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

// The user and tenant of the current request, from its access token, never from request parameters (ADR 0003).
final class RequestTenant {

    private RequestTenant() {}

    static Optional<UUID> userId() {
        return accessToken().map(AccessTokenClaims::userId);
    }

    static Optional<UUID> tenantId() {
        return accessToken().flatMap(AccessTokenClaims::organizationId);
    }

    private static Optional<Jwt> accessToken() {
        return SecurityContextHolder.getContext().getAuthentication() instanceof JwtAuthenticationToken authentication
                ? Optional.of(authentication.getToken())
                : Optional.empty();
    }
}
