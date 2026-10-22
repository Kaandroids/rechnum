package de.rechnum.identity;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.stereotype.Component;

@Component
class AccessTokens {

    // Short-lived because an access token cannot be revoked before logout blacklists it (ADR 0006).
    static final Duration VALIDITY = Duration.ofMinutes(15);

    // Lets logout find the session without the refresh cookie (ADR 0010).
    static final String SESSION_ID_CLAIM = "sid";

    private final JwtEncoder encoder;

    AccessTokens(JwtEncoder encoder) {
        this.encoder = encoder;
    }

    String issue(UUID userId, UUID sessionId, @Nullable UUID organizationId, Instant now) {
        return encode(userId, sessionId, organizationId, now, now.plus(VALIDITY));
    }

    // Keeps the expiry of the presented token: otherwise switching organizations again and again would
    // keep a user signed in without the refresh token and past the end of the session.
    String reissueForOrganization(Jwt accessToken, UUID organizationId, Instant now) {
        return encode(
                AccessTokenClaims.userId(accessToken),
                UUID.fromString(accessToken.getClaimAsString(SESSION_ID_CLAIM)),
                organizationId,
                now,
                accessToken.getExpiresAt());
    }

    private String encode(
            UUID userId, UUID sessionId, @Nullable UUID organizationId, Instant issuedAt, Instant expiresAt) {
        var claims = JwtClaimsSet.builder()
                .subject(userId.toString())
                // jti identifies the token on the logout blacklist (ADR 0006).
                .id(UUID.randomUUID().toString())
                .issuedAt(issuedAt)
                .expiresAt(expiresAt)
                .claim(SESSION_ID_CLAIM, sessionId.toString());
        if (organizationId != null) {
            claims.claim(AccessTokenClaims.ORGANIZATION, organizationId.toString());
        }
        var header = JwsHeader.with(MacAlgorithm.HS256).build();
        return encoder.encode(JwtEncoderParameters.from(header, claims.build())).getTokenValue();
    }
}
