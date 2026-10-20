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

    // Per IP only and generous, because an office shares one IP. No per-email limit on login: it
    // would let anyone lock a user out (ADR 0013).
    static final RateLimit LOGIN_PER_IP = new RateLimit("login-ip", 50, Duration.ofMinutes(15));
    static final RateLimit REFRESH_PER_IP = new RateLimit("refresh-ip", 300, Duration.ofMinutes(15));

    // Per email, so nobody can flood someone else's mailbox with reset links.
    static final RateLimit PASSWORD_RESET_REQUEST_PER_EMAIL =
            new RateLimit("password-reset-request-email", 3, Duration.ofHours(1));
    static final RateLimit PASSWORD_RESET_REQUEST_PER_IP =
            new RateLimit("password-reset-request-ip", 10, Duration.ofHours(1));
    static final RateLimit PASSWORD_RESET_PER_IP = new RateLimit("password-reset-ip", 20, Duration.ofHours(1));

    private AuthRateLimits() {}
}
