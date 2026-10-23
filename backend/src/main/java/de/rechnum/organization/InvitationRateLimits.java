package de.rechnum.organization;

import de.rechnum.ratelimit.RateLimit;
import java.time.Duration;

// Kept in code, not in configuration, so that a deployment cannot loosen them without a reviewed change (ADR 0013).
final class InvitationRateLimits {

    // Per inviting user and per invited email, so nobody can flood a mailbox with invitations.
    static final RateLimit INVITE_PER_USER = new RateLimit("invite-user", 20, Duration.ofHours(1));
    static final RateLimit INVITE_PER_EMAIL = new RateLimit("invite-email", 3, Duration.ofHours(1));

    // The links carry 256 random bits; the limit only bounds the load of guessing.
    static final RateLimit INVITATION_LINK_PER_IP = new RateLimit("invitation-link-ip", 30, Duration.ofHours(1));

    private InvitationRateLimits() {}
}
