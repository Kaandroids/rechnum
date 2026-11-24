package de.rechnum.invoice;

import de.rechnum.ratelimit.RateLimit;
import java.time.Duration;

// Kept in code, not in configuration, so that a deployment cannot loosen them without a reviewed change (ADR 0013).
final class InvoiceRateLimits {

    // Each correction judges the invoice again and adds to its history and to the audit log, which are never thinned
    // out: counted per person acting in an organization. A person checking invoices saves a few a minute at most.
    // Checking an invoice and taking the check back count here too (ADR 0046).
    static final RateLimit CHANGES_PER_MEMBER = new RateLimit("invoice-change-member", 600, Duration.ofHours(1));

    private InvoiceRateLimits() {}
}
