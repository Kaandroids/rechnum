package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.InvalidBearerTokenException;

/** The time-dependent branches of refreshing a session, with a clock the test moves. */
class SessionServiceTest {

    private static final String TOKEN = "refresh-token";
    private static final Instant START = Instant.parse("2026-10-21T10:00:00Z");

    private final UserSessionRepository sessions = mock(UserSessionRepository.class);
    private final RefreshTokenRepository refreshTokens = mock(RefreshTokenRepository.class);
    private final AccessTokens accessTokens = mock(AccessTokens.class);
    private final RevokedSessions revokedSessions = mock(RevokedSessions.class);
    private final OrganizationAccess organizationAccess = mock(OrganizationAccess.class);

    private final UserSession session = new UserSession(UUID.randomUUID(), START.plus(SessionService.ABSOLUTE_TIMEOUT));
    private final RefreshToken refreshToken =
            new RefreshToken(UUID.randomUUID(), SecureTokens.hash(TOKEN), START.plus(SessionService.IDLE_TIMEOUT));

    SessionServiceTest() {
        given(refreshTokens.findByTokenHash(SecureTokens.hash(TOKEN))).willReturn(Optional.of(refreshToken));
        given(sessions.findById(any())).willReturn(Optional.of(session));
        given(accessTokens.issue(any(), any(), any(), any())).willReturn("access-token");
    }

    private SessionService at(Instant now) {
        return new SessionService(
                sessions,
                refreshTokens,
                accessTokens,
                revokedSessions,
                organizationAccess,
                Clock.fixed(now, ZoneOffset.UTC));
    }

    @Test
    void rotatesAUsableToken() {
        var tokens = at(START).refresh(TOKEN, null);

        assertThat(tokens.refreshToken()).isNotEqualTo(TOKEN);
        assertThat(tokens.refreshTokenLifetime()).isEqualTo(SessionService.IDLE_TIMEOUT);
        assertThat(refreshToken.isUsed()).isTrue();
    }

    @Test
    void rejectsAReuseWithinTheIntervalWithoutRevoking() {
        at(START).refresh(TOKEN, null);

        assertThatThrownBy(() -> at(START.plus(SessionService.REUSE_INTERVAL.minusSeconds(1)))
                        .refresh(TOKEN, null))
                .isInstanceOf(InvalidRefreshTokenException.class);
        assertThat(session.isActive(START)).isTrue();
        verify(revokedSessions, never()).add(any());
    }

    @Test
    void revokesTheSessionOnAReuseAfterTheInterval() {
        at(START).refresh(TOKEN, null);

        assertThatThrownBy(() -> at(START.plus(SessionService.REUSE_INTERVAL)).refresh(TOKEN, null))
                .isInstanceOf(InvalidRefreshTokenException.class);
        assertThat(session.isActive(START.plus(SessionService.REUSE_INTERVAL))).isFalse();
        verify(revokedSessions).add(session.getId());
    }

    @Test
    void rejectsAnExpiredToken() {
        assertThatThrownBy(() -> at(START.plus(SessionService.IDLE_TIMEOUT)).refresh(TOKEN, null))
                .isInstanceOf(InvalidRefreshTokenException.class);
        assertThat(refreshToken.isUsed()).isFalse();
    }

    @Test
    void neverExtendsASessionBeyondItsAbsoluteTimeout() {
        var lastDay = START.plus(SessionService.ABSOLUTE_TIMEOUT).minus(Duration.ofDays(1));
        var nearTheEnd = new RefreshToken(UUID.randomUUID(), SecureTokens.hash(TOKEN), lastDay.plusSeconds(60));
        given(refreshTokens.findByTokenHash(SecureTokens.hash(TOKEN))).willReturn(Optional.of(nearTheEnd));

        var tokens = at(lastDay).refresh(TOKEN, null);

        assertThat(tokens.refreshTokenLifetime()).isEqualTo(Duration.ofDays(1));
    }

    @Test
    void aDeniedOrganizationLeavesTheTokenUsable() {
        var organizationId = UUID.randomUUID();
        given(organizationAccess.isGranted(session.getUserId(), organizationId)).willReturn(false);

        assertThatThrownBy(() -> at(START).refresh(TOKEN, organizationId))
                .isInstanceOf(OrganizationAccessDeniedException.class);
        assertThat(refreshToken.isUsed()).isFalse();
    }

    @Test
    void refreshIssuesTheAccessTokenForAGrantedOrganization() {
        var organizationId = UUID.randomUUID();
        given(organizationAccess.isGranted(session.getUserId(), organizationId)).willReturn(true);

        at(START).refresh(TOKEN, organizationId);

        verify(accessTokens).issue(session.getUserId(), session.getId(), organizationId, START);
    }

    @Test
    void selectingAnOrganizationKeepsTheRemainingLifetimeOfTheToken() {
        var organizationId = UUID.randomUUID();
        var accessToken = accessTokenExpiringAt(START.plus(Duration.ofMinutes(10)));
        given(organizationAccess.isGranted(session.getUserId(), organizationId)).willReturn(true);
        given(accessTokens.reissueForOrganization(accessToken, organizationId, START))
                .willReturn("organization-token");

        var issued = at(START).selectOrganization(accessToken, organizationId);

        assertThat(issued.accessToken()).isEqualTo("organization-token");
        assertThat(issued.lifetime()).isEqualTo(Duration.ofMinutes(10));
    }

    @Test
    void anExpiredTokenWithinTheClockSkewCannotSelectAnOrganization() {
        var organizationId = UUID.randomUUID();
        given(organizationAccess.isGranted(session.getUserId(), organizationId)).willReturn(true);
        var accessToken = accessTokenExpiringAt(START.minusSeconds(30));

        assertThatThrownBy(() -> at(START).selectOrganization(accessToken, organizationId))
                .isInstanceOf(InvalidBearerTokenException.class);
        verify(accessTokens, never()).reissueForOrganization(any(), any(), any());
    }

    @Test
    void selectingADeniedOrganizationIssuesNoToken() {
        var organizationId = UUID.randomUUID();
        var accessToken = accessTokenExpiringAt(START.plus(Duration.ofMinutes(10)));

        assertThatThrownBy(() -> at(START).selectOrganization(accessToken, organizationId))
                .isInstanceOf(OrganizationAccessDeniedException.class);
        verify(accessTokens, never()).reissueForOrganization(any(), any(), any());
    }

    private Jwt accessTokenExpiringAt(Instant expiresAt) {
        return Jwt.withTokenValue("access-token")
                .header("alg", "HS256")
                .subject(session.getUserId().toString())
                .claim(AccessTokenClaims.SESSION_ID, UUID.randomUUID().toString())
                .issuedAt(expiresAt.minus(AccessTokens.VALIDITY))
                .expiresAt(expiresAt)
                .build();
    }
}
