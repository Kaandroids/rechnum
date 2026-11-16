package de.rechnum;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.net.URI;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

/**
 * Application settings that differ per environment. They have no defaults (ADR 0005): a deployment without them fails
 * to start.
 *
 * @param frontendUrl base URL of the Angular app, used for links in emails and as the only origin allowed to use the
 *     refresh cookie (ADR 0009)
 * @param mail outgoing email settings
 * @param jwt access token signing settings
 * @param rateLimit rate limiting settings
 * @param documents where document originals are stored (ADR 0030)
 */
@Validated
@ConfigurationProperties("rechnum")
public record RechnumProperties(
        @NotNull URI frontendUrl,
        @Valid @NotNull Mail mail,
        @Valid @NotNull Jwt jwt,
        @Valid @NotNull RateLimit rateLimit,
        @Valid @NotNull Documents documents) {

    /** @param from sender address of all outgoing emails */
    public record Mail(@NotBlank String from) {}

    /** @param secret Base64-encoded HS256 signing key of at least 256 bits */
    public record Jwt(@NotBlank String secret) {}

    /** @param key Base64-encoded HMAC key of at least 256 bits for the rate limit keys in Redis (ADR 0015) */
    public record RateLimit(@NotBlank String key) {}

    /**
     * @param bucket the Cloud Storage bucket of document originals, with object retention and soft delete enabled (ADR
     *     0034)
     * @param storageHost a Cloud Storage emulator to use instead of Google Cloud, locally and in tests only
     */
    public record Documents(@NotBlank String bucket, URI storageHost) {}
}
