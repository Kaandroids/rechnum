package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.RechnumProperties;
import java.net.URI;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.Jwt;

class AccessTokensTest {

    private static final UUID USER = UUID.randomUUID();
    private static final UUID SESSION = UUID.randomUUID();
    private static final UUID ORGANIZATION = UUID.randomUUID();

    private final JwtConfiguration jwt = new JwtConfiguration(new RechnumProperties(
            URI.create("http://localhost:4200"),
            new RechnumProperties.Mail("no-reply@rechnum.test"),
            new RechnumProperties.Jwt(Base64.getEncoder().encodeToString(new byte[32])),
            new RechnumProperties.RateLimit("unused"),
            new RechnumProperties.Documents("unused", null),
            null));
    private final AccessTokens accessTokens = new AccessTokens(jwt.jwtEncoder());

    // JWT timestamps have whole seconds.
    private final Instant now = Instant.now().truncatedTo(ChronoUnit.SECONDS);

    @Test
    void aTokenWithoutOrganizationHasNoOrganizationClaim() {
        var token = decode(accessTokens.issue(USER, SESSION, null, now));

        assertThat(token.hasClaim(AccessTokenClaims.ORGANIZATION)).isFalse();
        assertThat(AccessTokenClaims.organizationId(token)).isEmpty();
        assertThat(AccessTokenClaims.userId(token)).isEqualTo(USER);
    }

    @Test
    void aTokenForAnOrganizationCarriesIt() {
        var token = decode(accessTokens.issue(USER, SESSION, ORGANIZATION, now));

        assertThat(AccessTokenClaims.organizationId(token)).contains(ORGANIZATION);
        assertThat(token.getExpiresAt()).isEqualTo(now.plus(AccessTokens.VALIDITY));
    }

    @Test
    void reissuingKeepsUserSessionAndExpiryButIsANewToken() {
        var original = decode(accessTokens.issue(USER, SESSION, null, now));
        var later = now.plusSeconds(300);

        var reissued = decode(accessTokens.reissueForOrganization(original, ORGANIZATION, later));

        assertThat(AccessTokenClaims.userId(reissued)).isEqualTo(USER);
        assertThat(reissued.getClaimAsString(AccessTokenClaims.SESSION_ID)).isEqualTo(SESSION.toString());
        assertThat(AccessTokenClaims.organizationId(reissued)).contains(ORGANIZATION);
        assertThat(reissued.getIssuedAt()).isEqualTo(later);
        assertThat(reissued.getExpiresAt()).isEqualTo(original.getExpiresAt());
        assertThat(reissued.getId()).isNotEqualTo(original.getId());
    }

    private Jwt decode(String token) {
        return jwt.jwtDecoder().decode(token);
    }
}
