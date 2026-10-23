package de.rechnum.tenancy;

import de.rechnum.identity.AccessTokenClaims;
import java.util.Optional;
import java.util.UUID;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

/**
 * The tenant and user of the current request, from its access token, never from request parameters (ADR 0003). Empty
 * when the request has none.
 */
record RequestTenant(String tenantId, String userId) {

    private static final RequestTenant NONE = new RequestTenant("", "");

    static RequestTenant current() {
        return accessToken()
                .map(token -> new RequestTenant(
                        AccessTokenClaims.organizationId(token)
                                .map(UUID::toString)
                                .orElse(""),
                        AccessTokenClaims.userId(token).toString()))
                .orElse(NONE);
    }

    static Optional<UUID> tenant() {
        return accessToken().flatMap(AccessTokenClaims::organizationId);
    }

    private static Optional<Jwt> accessToken() {
        return SecurityContextHolder.getContext().getAuthentication() instanceof JwtAuthenticationToken authentication
                ? Optional.of(authentication.getToken())
                : Optional.empty();
    }
}
