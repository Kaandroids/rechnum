package de.rechnum.ratelimit;

import io.github.bucket4j.BucketConfiguration;
import io.github.bucket4j.ConsumptionProbe;
import io.github.bucket4j.distributed.proxy.ProxyManager;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.HexFormat;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

@Component
public class RateLimiter {

    private static final Logger log = LoggerFactory.getLogger(RateLimiter.class);

    private static final String KEY_PREFIX = "rechnum:rate-limit:";

    private final ProxyManager<String> buckets;

    RateLimiter(ProxyManager<String> buckets) {
        this.buckets = buckets;
    }

    /**
     * Takes one request from the bucket of {@code key}.
     *
     * @throws org.springframework.web.ErrorResponseException {@code 429} with {@code Retry-After} when the limit is
     *     exhausted, {@code 503} when Redis is unreachable (fail closed, ADR 0013)
     */
    public void consume(RateLimit limit, String key) {
        var configuration = BucketConfiguration.builder()
                .addLimit(bandwidth ->
                        bandwidth.capacity(limit.requests()).refillGreedy(limit.requests(), limit.period()))
                .build();
        var bucket = buckets.builder().build(KEY_PREFIX + limit.name() + ":" + hash(key), () -> configuration);

        ConsumptionProbe probe;
        try {
            probe = bucket.tryConsumeAndReturnRemaining(1);
        } catch (RuntimeException e) {
            // Any failure here is Redis being unreachable or timing out.
            log.error("Could not check rate limit {}", limit.name(), e);
            throw new RateLimiterUnavailableException(e);
        }
        if (!probe.isConsumed()) {
            // Rounded up, so a client that waits exactly this long gets a token.
            var retryAfter = Duration.ofSeconds(Math.ceilDiv(probe.getNanosToWaitForRefill(), 1_000_000_000L));
            throw new RateLimitExceededException(retryAfter);
        }
    }

    // Keys are IP addresses and emails, which are personal data (GDPR Art. 4(1)): Redis only sees
    // their hashes (ADR 0013).
    private static String hash(String key) {
        try {
            var digest = MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is required by every Java platform", e);
        }
    }
}
