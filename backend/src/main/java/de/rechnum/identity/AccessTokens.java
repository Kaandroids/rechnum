package de.rechnum.identity;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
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

    String issue(UUID userId, UUID sessionId, Instant now) {
        var claims = JwtClaimsSet.builder()
                .subject(userId.toString())
                // jti identifies the token on the logout blacklist (ADR 0006).
                .id(UUID.randomUUID().toString())
                .issuedAt(now)
                .expiresAt(now.plus(VALIDITY))
                .claim(SESSION_ID_CLAIM, sessionId.toString())
                .build();
        var header = JwsHeader.with(MacAlgorithm.HS256).build();
        return encoder.encode(JwtEncoderParameters.from(header, claims)).getTokenValue();
    }
}
