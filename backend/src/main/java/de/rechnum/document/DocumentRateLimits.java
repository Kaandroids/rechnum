package de.rechnum.document;

import de.rechnum.ratelimit.RateLimit;
import java.time.Duration;

// Kept in code, not in configuration, so that a deployment cannot loosen them without a reviewed change (ADR 0013).
// What is stored stays for years (ADR 0034), so the volume is bounded before it is taken in, not cleaned up after
// (ADR 0031).
final class DocumentRateLimits {

    // Per person acting in an organization, member or advisor alike, so one cannot use up the others' uploads.
    static final RateLimit UPLOADS_PER_MEMBER = new RateLimit("document-upload-member", 300, Duration.ofHours(1));
    static final RateLimit UPLOADS_PER_ORGANIZATION = new RateLimit("document-upload", 2_000, Duration.ofHours(1));
    static final RateLimit BYTES_PER_ORGANIZATION =
            new RateLimit("document-upload-bytes", 2L * 1024 * 1024 * 1024, Duration.ofDays(1));

    // Every look at a document in its window downloads its file, so far more than uploads; bounded all the same, since
    // each one streams the whole file through the backend from Cloud Storage.
    static final RateLimit DOWNLOADS_PER_MEMBER = new RateLimit("document-download-member", 1_000, Duration.ofHours(1));
    static final RateLimit DOWNLOADS_PER_ORGANIZATION = new RateLimit("document-download", 10_000, Duration.ofHours(1));

    private DocumentRateLimits() {}
}
