package de.rechnum.ratelimit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatNoException;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.TestcontainersConfiguration;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.HexFormat;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;

@SpringBootTest
@Import(TestcontainersConfiguration.class)
class RateLimiterIntegrationTest {

    @Autowired
    private RateLimiter rateLimiter;

    @Autowired
    private StringRedisTemplate redis;

    @Test
    void rejectsRequestsBeyondTheLimitWithRetryAfter() {
        var limit = new RateLimit(uniqueName(), 3, Duration.ofHours(1));
        for (int i = 0; i < 3; i++) {
            rateLimiter.consume(limit, "key");
        }

        assertThatThrownBy(() -> rateLimiter.consume(limit, "key"))
                .isInstanceOfSatisfying(RateLimitExceededException.class, e -> {
                    assertThat(e.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
                    // Three tokens per hour refill one every 20 minutes.
                    assertThat(Long.parseLong(e.getHeaders().getFirst(HttpHeaders.RETRY_AFTER)))
                            .isBetween(1190L, 1200L);
                });
    }

    @Test
    void keysHaveSeparateBuckets() {
        var limit = new RateLimit(uniqueName(), 1, Duration.ofHours(1));
        rateLimiter.consume(limit, "first");

        assertThatNoException().isThrownBy(() -> rateLimiter.consume(limit, "second"));
    }

    @Test
    void redisNeverSeesTheKeyInPlainText() throws NoSuchAlgorithmException {
        var limit = new RateLimit(uniqueName(), 1, Duration.ofHours(1));
        rateLimiter.consume(limit, "user@example.com");

        var keys = redis.keys("rechnum:rate-limit:" + limit.name() + ":*");
        assertThat(keys)
                .singleElement()
                .asString()
                .doesNotContain("user@example.com")
                // Keyed, so that nobody can hash candidate addresses and compare (ADR 0015).
                .doesNotContain(sha256("user@example.com"));
        assertThat(redis.getExpire(keys.iterator().next())).isPositive();
    }

    private static String sha256(String value) throws NoSuchAlgorithmException {
        return HexFormat.of()
                .formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
    }

    private static String uniqueName() {
        return "test-" + UUID.randomUUID();
    }
}
