package de.rechnum.organization;

import de.rechnum.ratelimit.RateLimit;
import java.time.Duration;

// Kept in code, not in configuration, so that a deployment cannot loosen them without a reviewed change (ADR 0013).
final class AuditLogRateLimits {

    // A check recomputes every hash of the organization's log (ADR 0027). Per member of an organization, so that one
    // member cannot use up the checks of the others, nor the checks in one organization those in another; and per
    // organization, which bounds the load however many members it has.
    static final RateLimit CHECK_PER_MEMBER = new RateLimit("audit-log-check-member", 10, Duration.ofHours(1));
    static final RateLimit CHECK_PER_ORGANIZATION = new RateLimit("audit-log-check", 60, Duration.ofHours(1));

    // An export reads every entry it holds, like a check: limited the same way, counted apart (ADR 0028).
    static final RateLimit EXPORT_PER_MEMBER = new RateLimit("audit-log-export-member", 10, Duration.ofHours(1));
    static final RateLimit EXPORT_PER_ORGANIZATION = new RateLimit("audit-log-export", 60, Duration.ofHours(1));

    private AuditLogRateLimits() {}
}
