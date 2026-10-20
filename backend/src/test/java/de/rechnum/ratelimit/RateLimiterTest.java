package de.rechnum.ratelimit;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.RETURNS_DEEP_STUBS;
import static org.mockito.Mockito.mock;

import io.github.bucket4j.distributed.proxy.ProxyManager;
import io.lettuce.core.RedisConnectionException;
import java.time.Duration;
import java.util.function.Supplier;
import org.junit.jupiter.api.Test;

class RateLimiterTest {

    @Test
    @SuppressWarnings("unchecked")
    void failsClosedWhenRedisIsUnreachable() {
        ProxyManager<String> buckets = mock(ProxyManager.class, RETURNS_DEEP_STUBS);
        given(buckets.builder().build(any(String.class), any(Supplier.class)).tryConsumeAndReturnRemaining(anyLong()))
                .willThrow(new RedisConnectionException("Redis is down"));
        var rateLimiter = new RateLimiter(buckets);

        assertThatThrownBy(() -> rateLimiter.consume(new RateLimit("test", 1, Duration.ofHours(1)), "key"))
                .isInstanceOf(RateLimiterUnavailableException.class);
    }
}
