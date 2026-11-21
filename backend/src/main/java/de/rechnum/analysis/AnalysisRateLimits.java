package de.rechnum.analysis;

import de.rechnum.ratelimit.RateLimit;
import java.time.Duration;

// Kept in code, not in configuration, so that a deployment cannot loosen them without a reviewed change (ADR 0013).
final class AnalysisRateLimits {

    // Running an analysis again later means paid calls to a model. A retry counts per person acting in an
    // organization, so one cannot use up the others' retries.
    static final RateLimit RETRIES_PER_MEMBER = new RateLimit("analysis-retry-member", 60, Duration.ofHours(1));

    // Every run started again counts per organization: by a retry, and by restoring a document whose run was
    // cancelled, so putting a document in the trash and taking it out again is no way around the retries' limit.
    static final RateLimit RUNS_AGAIN_PER_ORGANIZATION = new RateLimit("analysis-again", 300, Duration.ofHours(1));

    private AnalysisRateLimits() {}
}
