package de.rechnum.identity;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.InvalidBearerTokenException;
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
    private final OrganizationAccess organizationAccess;
    private final Clock clock;

    SessionService(
            UserSessionRepository sessions,
            RefreshTokenRepository refreshTokens,
            AccessTokens accessTokens,
            RevokedSessions revokedSessions,
            OrganizationAccess organizationAccess,
            Clock clock) {
        this.sessions = sessions;
        this.refreshTokens = refreshTokens;
        this.accessTokens = accessTokens;
        this.revokedSessions = revokedSessions;
        this.organizationAccess = organizationAccess;
        this.clock = clock;
    }

    @Transactional
    IssuedTokens start(UUID userId) {
        var now = clock.instant();
        var session = sessions.save(new UserSession(userId, now.plus(ABSOLUTE_TIMEOUT)));
        return issueTokens(session, null, now);
    }

    /**
     * Rotates the refresh token (ADR 0006): the presented token becomes unusable and a new one is issued for the same
     * session. Presenting a used token again revokes the session, because it means the token was copied. The new access
     * token is issued for the given organization, if any: the session itself has none, so tabs can work in different
     * organizations (ADR 0019).
     */
    // A rejection must not roll back: the revocation after a detected reuse has to stick.
    @Transactional(noRollbackFor = InvalidRefreshTokenException.class)
    IssuedTokens refresh(String refreshToken, @Nullable UUID organizationId) {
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

        // Before the token is used up, so the client can still refresh without the organization.
        if (organizationId != null) {
            requireAccess(session.getUserId(), organizationId);
        }

        token.markUsed(now);
        return issueTokens(session, organizationId, now);
    }

    /** Issues an access token for another organization of the same session (ADR 0019). */
    @Transactional(readOnly = true)
    IssuedAccessToken selectOrganization(Jwt accessToken, UUID organizationId) {
        var now = clock.instant();
        // The decoder accepts tokens shortly past their expiry to allow for clock skew; a token issued
        // from one would already be expired.
        if (!accessToken.getExpiresAt().isAfter(now)) {
            throw new InvalidBearerTokenException("Access token has expired");
        }
        requireAccess(AccessTokenClaims.userId(accessToken), organizationId);
        return new IssuedAccessToken(
                accessTokens.reissueForOrganization(accessToken, organizationId, now),
                Duration.between(now, accessToken.getExpiresAt()));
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

    private void requireAccess(UUID userId, UUID organizationId) {
        if (!organizationAccess.isGranted(userId, organizationId)) {
            throw new OrganizationAccessDeniedException();
        }
    }

    private IssuedTokens issueTokens(UserSession session, @Nullable UUID organizationId, Instant now) {
        var refreshToken = SecureTokens.generate();
        // The idle timeout restarts with every refresh, but never beyond the absolute timeout.
        var refreshTokenExpiresAt = min(now.plus(IDLE_TIMEOUT), session.getExpiresAt());
        refreshTokens.save(new RefreshToken(session.getId(), SecureTokens.hash(refreshToken), refreshTokenExpiresAt));

        return new IssuedTokens(
                accessTokens.issue(session.getUserId(), session.getId(), organizationId, now),
                refreshToken,
                Duration.between(now, refreshTokenExpiresAt));
    }

    private static Instant min(Instant a, Instant b) {
        return a.isBefore(b) ? a : b;
    }

    record IssuedTokens(String accessToken, String refreshToken, Duration refreshTokenLifetime) {}

    record IssuedAccessToken(String accessToken, Duration lifetime) {}
}
