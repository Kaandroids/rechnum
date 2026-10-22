package de.rechnum.identity;

import java.util.Optional;
import java.util.UUID;
import org.springframework.security.oauth2.jwt.Jwt;

/** The claims of an access token that other modules read. */
public final class AccessTokenClaims {

    // Lets logout find the session without the refresh cookie (ADR 0010).
    static final String SESSION_ID = "sid";

    // The organization the token acts in; only set after the user selected one (ADR 0019).
    static final String ORGANIZATION = "org";

    private AccessTokenClaims() {}

    public static UUID userId(Jwt accessToken) {
        return UUID.fromString(accessToken.getSubject());
    }

    static UUID sessionId(Jwt accessToken) {
        return UUID.fromString(accessToken.getClaimAsString(SESSION_ID));
    }

    public static Optional<UUID> organizationId(Jwt accessToken) {
        return Optional.ofNullable(accessToken.getClaimAsString(ORGANIZATION)).map(UUID::fromString);
    }
}
