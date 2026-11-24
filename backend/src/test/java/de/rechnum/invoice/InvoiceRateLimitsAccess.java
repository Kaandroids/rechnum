package de.rechnum.invoice;

import de.rechnum.ratelimit.RateLimit;

/** The invoice module's limits for tests outside it, which use up a limit to reach it. */
public final class InvoiceRateLimitsAccess {

    public static final RateLimit CHANGES_PER_MEMBER = InvoiceRateLimits.CHANGES_PER_MEMBER;

    private InvoiceRateLimitsAccess() {}
}
