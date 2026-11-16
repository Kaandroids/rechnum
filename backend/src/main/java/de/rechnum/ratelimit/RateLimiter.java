package de.rechnum.ratelimit;

import de.rechnum.RechnumProperties;
import io.github.bucket4j.BucketConfiguration;
import io.github.bucket4j.ConsumptionProbe;
import io.github.bucket4j.distributed.proxy.ProxyManager;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.time.Duration;
import java.util.Base64;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

@Component
public class RateLimiter {

    private static final Logger log = LoggerFactory.getLogger(RateLimiter.class);

    private static final String KEY_PREFIX = "rechnum:rate-limit:";
    private static final String HMAC = "HmacSHA256";

    // A HMAC key shorter than the hash output weakens it (RFC 2104, section 3).
    private static final int MIN_KEY_BYTES = 32;

    private final ProxyManager<String> buckets;
    private final SecretKeySpec hashKey;

    RateLimiter(ProxyManager<String> buckets, RechnumProperties properties) {
        this.buckets = buckets;
        var key = Base64.getDecoder().decode(properties.rateLimit().key());
        if (key.length < MIN_KEY_BYTES) {
            throw new IllegalStateException("rechnum.rate-limit.key must be at least " + MIN_KEY_BYTES + " bytes");
        }
        this.hashKey = new SecretKeySpec(key, HMAC);
    }

    /**
     * Takes one request from the bucket of {@code key}.
     *
     * @throws org.springframework.web.ErrorResponseException {@code 429} with {@code Retry-After} when the limit is
     *     exhausted, {@code 503} when Redis is unreachable (fail closed, ADR 0013)
     */
    public void consume(RateLimit limit, String key) {
        consume(limit, key, 1);
    }

    /**
     * Takes {@code amount} from the bucket of {@code key}, for a limit counted in something other than requests, such
     * as bytes.
     *
     * @throws org.springframework.web.ErrorResponseException as {@link #consume(RateLimit, String)}
     */
    public void consume(RateLimit limit, String key, long amount) {
        var configuration = BucketConfiguration.builder()
                .addLimit(bandwidth ->
                        bandwidth.capacity(limit.requests()).refillGreedy(limit.requests(), limit.period()))
                .build();
        var bucket = buckets.builder().build(KEY_PREFIX + limit.name() + ":" + hash(key), () -> configuration);

        ConsumptionProbe probe;
        try {
            probe = bucket.tryConsumeAndReturnRemaining(amount);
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
    // keyed hashes. A plain hash would not protect them: there are only 2^32 IPv4 addresses, and
    // emails can be guessed from a dictionary (ADR 0015).
    private String hash(String key) {
        try {
            var mac = Mac.getInstance(HMAC);
            mac.init(hashKey);
            return HexFormat.of().formatHex(mac.doFinal(key.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("HmacSHA256 is required by every Java platform", e);
        }
    }
}
