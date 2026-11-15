package de.rechnum.organization;

import de.rechnum.ratelimit.RateLimit;
import java.time.Duration;

// Kept in code, not in configuration, so that a deployment cannot loosen them without a reviewed change (ADR 0013).
final class AuditLogRateLimits {

    // A check recomputes every hash of the organization's log, which only grows; members share the limit.
    static final RateLimit CHECK_PER_ORGANIZATION = new RateLimit("audit-log-check", 30, Duration.ofHours(1));

    private AuditLogRateLimits() {}
}
