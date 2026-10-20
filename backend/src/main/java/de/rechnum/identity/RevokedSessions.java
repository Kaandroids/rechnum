package de.rechnum.identity;

import java.time.Duration;
import java.util.UUID;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

/**
 * Sessions whose access tokens must be rejected before they expire (ADR 0012). An entry only has to live as long as an
 * access token of the session can still be valid.
 */
@Component
class RevokedSessions {

    // Matches the default clock skew of Spring's JwtTimestampValidator, which accepts tokens up to
    // this long after their expiry.
    private static final Duration DECODER_CLOCK_SKEW = Duration.ofSeconds(60);

    static final Duration RETENTION = AccessTokens.VALIDITY.plus(DECODER_CLOCK_SKEW);

    private static final String KEY_PREFIX = "rechnum:revoked-session:";

    private final StringRedisTemplate redis;

    RevokedSessions(StringRedisTemplate redis) {
        this.redis = redis;
    }

    void add(UUID sessionId) {
        redis.opsForValue().set(KEY_PREFIX + sessionId, "", RETENTION);
    }

    boolean contains(String sessionId) {
        return Boolean.TRUE.equals(redis.hasKey(KEY_PREFIX + sessionId));
    }
}
