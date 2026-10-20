package de.rechnum.identity;

import de.rechnum.ratelimit.RateLimit;
import java.time.Duration;

// Limits of ADR 0013. Kept in code, not in configuration, so that a deployment cannot loosen them
// without a reviewed change.
final class AuthRateLimits {

    // Per email, so nobody can flood someone else's mailbox with registration links.
    static final RateLimit REGISTER_PER_EMAIL = new RateLimit("register-email", 3, Duration.ofHours(1));
    static final RateLimit REGISTER_PER_IP = new RateLimit("register-ip", 10, Duration.ofHours(1));
    static final RateLimit COMPLETE_REGISTRATION_PER_IP =
            new RateLimit("complete-registration-ip", 20, Duration.ofHours(1));

    private AuthRateLimits() {}
}
