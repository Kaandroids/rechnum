package de.rechnum.identity;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class SessionService {

    // Session lifetime (ADR 0010). Kept in code, not in configuration, so that a deployment cannot
    // extend sessions without a reviewed change.
    static final Duration IDLE_TIMEOUT = Duration.ofDays(14);
    static final Duration ABSOLUTE_TIMEOUT = Duration.ofDays(30);

    private final UserSessionRepository sessions;
    private final RefreshTokenRepository refreshTokens;
    private final AccessTokens accessTokens;

    SessionService(UserSessionRepository sessions, RefreshTokenRepository refreshTokens, AccessTokens accessTokens) {
        this.sessions = sessions;
        this.refreshTokens = refreshTokens;
        this.accessTokens = accessTokens;
    }

    @Transactional
    IssuedTokens start(UUID userId) {
        var now = Instant.now();
        var session = sessions.save(new UserSession(userId, now.plus(ABSOLUTE_TIMEOUT)));

        var refreshToken = SecureTokens.generate();
        var refreshTokenExpiresAt = now.plus(IDLE_TIMEOUT);
        refreshTokens.save(new RefreshToken(session.getId(), SecureTokens.hash(refreshToken), refreshTokenExpiresAt));

        return new IssuedTokens(accessTokens.issue(userId, session.getId(), now), refreshToken, refreshTokenExpiresAt);
    }

    record IssuedTokens(String accessToken, String refreshToken, Instant refreshTokenExpiresAt) {}
}
