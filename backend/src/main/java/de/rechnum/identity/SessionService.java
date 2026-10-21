package de.rechnum.identity;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class SessionService {

    // Session lifetime (ADR 0010). Kept in code, not in configuration, so that a deployment cannot
    // extend sessions without a reviewed change.
    static final Duration IDLE_TIMEOUT = Duration.ofDays(14);
    static final Duration ABSOLUTE_TIMEOUT = Duration.ofDays(30);

    // Tabs sharing the refresh cookie send the same token at once; only a later replay counts as
    // theft (ADR 0011).
    static final Duration REUSE_INTERVAL = Duration.ofSeconds(30);

    private static final Logger log = LoggerFactory.getLogger(SessionService.class);

    private final UserSessionRepository sessions;
    private final RefreshTokenRepository refreshTokens;
    private final AccessTokens accessTokens;
    private final RevokedSessions revokedSessions;
    private final Clock clock;

    SessionService(
            UserSessionRepository sessions,
            RefreshTokenRepository refreshTokens,
            AccessTokens accessTokens,
            RevokedSessions revokedSessions,
            Clock clock) {
        this.sessions = sessions;
        this.refreshTokens = refreshTokens;
        this.accessTokens = accessTokens;
        this.revokedSessions = revokedSessions;
        this.clock = clock;
    }

    @Transactional
    IssuedTokens start(UUID userId) {
        var now = clock.instant();
        var session = sessions.save(new UserSession(userId, now.plus(ABSOLUTE_TIMEOUT)));
        return issueTokens(session, now);
    }

    /**
     * Rotates the refresh token (ADR 0006): the presented token becomes unusable and a new one is issued for the same
     * session. Presenting a used token again revokes the session, because it means the token was copied.
     */
    // A rejection must not roll back: the revocation after a detected reuse has to stick.
    @Transactional(noRollbackFor = InvalidRefreshTokenException.class)
    IssuedTokens refresh(String refreshToken) {
        var now = clock.instant();
        var token = refreshTokens
                .findByTokenHash(SecureTokens.hash(refreshToken))
                .orElseThrow(InvalidRefreshTokenException::new);
        var session = sessions.findById(token.getSessionId()).orElseThrow(InvalidRefreshTokenException::new);

        if (token.isUsed()) {
            if (!token.wasUsedWithin(REUSE_INTERVAL, now) && session.isActive(now)) {
                revoke(session, now);
                log.warn("Refresh token reuse detected, session {} revoked", session.getId());
            }
            throw new InvalidRefreshTokenException();
        }
        if (token.isExpired(now) || !session.isActive(now)) {
            throw new InvalidRefreshTokenException();
        }

        token.markUsed(now);
        return issueTokens(session, now);
    }

    @Transactional
    void end(UUID sessionId) {
        sessions.findById(sessionId).ifPresent(session -> revoke(session, clock.instant()));
    }

    @Transactional
    void endAll(UUID userId) {
        var now = clock.instant();
        sessions.findAllByUserIdAndRevokedAtIsNull(userId).forEach(session -> revoke(session, now));
    }

    // Redis is written inside the transaction: if it is unreachable, the revocation fails as a whole
    // instead of leaving the session's access tokens valid (ADR 0012).
    private void revoke(UserSession session, Instant now) {
        session.revoke(now);
        revokedSessions.add(session.getId());
    }

    private IssuedTokens issueTokens(UserSession session, Instant now) {
        var refreshToken = SecureTokens.generate();
        // The idle timeout restarts with every refresh, but never beyond the absolute timeout.
        var refreshTokenExpiresAt = min(now.plus(IDLE_TIMEOUT), session.getExpiresAt());
        refreshTokens.save(new RefreshToken(session.getId(), SecureTokens.hash(refreshToken), refreshTokenExpiresAt));

        return new IssuedTokens(
                accessTokens.issue(session.getUserId(), session.getId(), now),
                refreshToken,
                Duration.between(now, refreshTokenExpiresAt));
    }

    private static Instant min(Instant a, Instant b) {
        return a.isBefore(b) ? a : b;
    }

    record IssuedTokens(String accessToken, String refreshToken, Duration refreshTokenLifetime) {}
}
