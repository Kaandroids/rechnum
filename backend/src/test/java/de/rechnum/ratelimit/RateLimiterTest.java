package de.rechnum.ratelimit;

import static org.assertj.core.api.Assertions.assertThatIllegalStateException;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.RETURNS_DEEP_STUBS;
import static org.mockito.Mockito.mock;

import de.rechnum.RechnumProperties;
import io.github.bucket4j.distributed.proxy.ProxyManager;
import io.lettuce.core.RedisConnectionException;
import java.net.URI;
import java.time.Duration;
import java.util.Base64;
import java.util.function.Supplier;
import org.junit.jupiter.api.Test;

class RateLimiterTest {

    private static final String KEY = Base64.getEncoder().encodeToString(new byte[32]);

    @Test
    @SuppressWarnings("unchecked")
    void failsClosedWhenRedisIsUnreachable() {
        ProxyManager<String> buckets = mock(ProxyManager.class, RETURNS_DEEP_STUBS);
        given(buckets.builder().build(any(String.class), any(Supplier.class)).tryConsumeAndReturnRemaining(anyLong()))
                .willThrow(new RedisConnectionException("Redis is down"));
        var rateLimiter = new RateLimiter(buckets, properties(KEY));

        assertThatThrownBy(() -> rateLimiter.consume(new RateLimit("test", 1, Duration.ofHours(1)), "key"))
                .isInstanceOf(RateLimiterUnavailableException.class);
    }

    @Test
    @SuppressWarnings("unchecked")
    void rejectsKeysShorterThan256Bits() {
        var shortKey = Base64.getEncoder().encodeToString(new byte[31]);

        assertThatIllegalStateException()
                .isThrownBy(() -> new RateLimiter(mock(ProxyManager.class), properties(shortKey)));
    }

    private static RechnumProperties properties(String rateLimitKey) {
        return new RechnumProperties(
                URI.create("http://localhost:4200"),
                new RechnumProperties.Mail("no-reply@rechnum.test"),
                new RechnumProperties.Jwt("unused"),
                new RechnumProperties.RateLimit(rateLimitKey),
                new RechnumProperties.Documents("unused", null),
                null);
    }
}
