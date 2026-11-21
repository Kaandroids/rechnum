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
 * @param analysis how documents are analysed (ADR 0038)
 */
@Validated
@ConfigurationProperties("rechnum")
public record RechnumProperties(
        @NotNull URI frontendUrl,
        @Valid @NotNull Mail mail,
        @Valid @NotNull Jwt jwt,
        @Valid @NotNull RateLimit rateLimit,
        @Valid @NotNull Documents documents,
        @Valid @NotNull Analysis analysis) {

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

    /** @param model the model that reads documents */
    public record Analysis(@Valid @NotNull Model model) {

        /**
         * @param provider who answers: Gemini on Google Cloud, or answers recorded beforehand, which is for development
         *     and tests only and calls nobody
         * @param project the Google Cloud project the calls are made and billed in; for Gemini only, as the rest
         * @param location where Google processes the calls: {@code eu}, never {@code global} (ADR 0038)
         * @param endpoint the endpoint of that location
         * @param name the model, such as {@code gemini-3.5-flash-lite}
         */
        public record Model(@NotNull Provider provider, String project, String location, URI endpoint, String name) {

            public enum Provider {
                GEMINI,
                RECORDED
            }
        }
    }
}
