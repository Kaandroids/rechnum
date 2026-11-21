package de.rechnum.analysis;

import de.rechnum.ratelimit.RateLimit;
import java.time.Duration;

// Kept in code, not in configuration, so that a deployment cannot loosen them without a reviewed change (ADR 0013).
final class AnalysisRateLimits {

    // A retry runs the analysis again, which later means paid calls to a model. Per person acting in an organization,
    // so one cannot use up the others' retries, and per organization.
    static final RateLimit RETRIES_PER_MEMBER = new RateLimit("analysis-retry-member", 60, Duration.ofHours(1));
    static final RateLimit RETRIES_PER_ORGANIZATION = new RateLimit("analysis-retry", 300, Duration.ofHours(1));

    private AnalysisRateLimits() {}
}
