package de.rechnum.ratelimit;

import io.github.bucket4j.distributed.ExpirationAfterWriteStrategy;
import io.github.bucket4j.distributed.proxy.ProxyManager;
import io.github.bucket4j.redis.lettuce.Bucket4jLettuce;
import io.lettuce.core.ClientOptions;
import io.lettuce.core.RedisClient;
import io.lettuce.core.RedisURI;
import io.lettuce.core.SocketOptions;
import io.lettuce.core.api.StatefulRedisConnection;
import io.lettuce.core.codec.ByteArrayCodec;
import io.lettuce.core.codec.RedisCodec;
import io.lettuce.core.codec.StringCodec;
import java.time.Duration;
import org.springframework.boot.data.redis.autoconfigure.DataRedisConnectionDetails;
import org.springframework.boot.data.redis.autoconfigure.DataRedisProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
class RateLimitConfiguration {

    // Keeps a bucket in Redis a little longer than it needs to refill, then drops it.
    private static final Duration BUCKET_EXPIRY_MARGIN = Duration.ofSeconds(10);

    // Bucket4j talks to Lettuce directly. It gets its own client built from the same settings as
    // Spring Data Redis (ADR 0013): borrowing Spring's client would leave a closed connection behind
    // whenever Spring stops and restarts its connection factory.
    @Bean(destroyMethod = "shutdown")
    RedisClient rateLimitRedisClient(DataRedisConnectionDetails connectionDetails, DataRedisProperties properties) {
        if (connectionDetails.getSentinel() != null
                || connectionDetails.getCluster() != null
                || connectionDetails.getSslBundle() != null) {
            throw new IllegalStateException("Rate limiting supports standalone Redis without SSL bundles only");
        }
        var standalone = connectionDetails.getStandalone();
        var uri = RedisURI.builder()
                .withHost(standalone.getHost())
                .withPort(standalone.getPort())
                .withDatabase(standalone.getDatabase())
                .withSsl(properties.getSsl().isEnabled());
        if (connectionDetails.getPassword() != null) {
            uri.withAuthentication(
                    connectionDetails.getUsername(),
                    connectionDetails.getPassword().toCharArray());
        }
        if (properties.getTimeout() != null) {
            uri.withTimeout(properties.getTimeout());
        }

        var client = RedisClient.create(uri.build());
        if (properties.getConnectTimeout() != null) {
            client.setOptions(ClientOptions.builder()
                    .socketOptions(SocketOptions.builder()
                            .connectTimeout(properties.getConnectTimeout())
                            .build())
                    .build());
        }
        return client;
    }

    @Bean(destroyMethod = "close")
    StatefulRedisConnection<String, byte[]> rateLimitRedisConnection(RedisClient rateLimitRedisClient) {
        return rateLimitRedisClient.connect(RedisCodec.of(StringCodec.UTF8, ByteArrayCodec.INSTANCE));
    }

    @Bean
    ProxyManager<String> rateLimitBuckets(StatefulRedisConnection<String, byte[]> rateLimitRedisConnection) {
        return Bucket4jLettuce.casBasedBuilder(rateLimitRedisConnection)
                .expirationAfterWrite(
                        ExpirationAfterWriteStrategy.basedOnTimeForRefillingBucketUpToMax(BUCKET_EXPIRY_MARGIN))
                .build();
    }
}
