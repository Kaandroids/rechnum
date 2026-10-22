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
}
