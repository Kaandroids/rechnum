package de.rechnum.identity;

import de.rechnum.identity.IdentityMailEvents.PasswordChangedMailRequested;
import de.rechnum.identity.IdentityMailEvents.PasswordResetLinkRequested;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class PasswordResetService {

    // Short, because whoever holds the link can take over the account (ADR 0006).
    static final Duration TOKEN_VALIDITY = Duration.ofMinutes(30);

    private final UserRepository users;
    private final PasswordResetTokenRepository tokens;
    private final SessionService sessions;
    private final PasswordEncoder passwordEncoder;
    private final ApplicationEventPublisher events;
    private final Clock clock;

    PasswordResetService(
            UserRepository users,
            PasswordResetTokenRepository tokens,
            SessionService sessions,
            PasswordEncoder passwordEncoder,
            ApplicationEventPublisher events,
            Clock clock) {
        this.users = users;
        this.tokens = tokens;
        this.sessions = sessions;
        this.passwordEncoder = passwordEncoder;
        this.events = events;
        this.clock = clock;
    }

    /**
     * Sends a reset link if the email has an account. Callers get the same result either way, so the reset cannot be
     * used to find out which emails have accounts (ADR 0006).
     */
    @Transactional
    void requestReset(String email) {
        users.findByEmail(EmailAddresses.normalize(email)).ifPresent(user -> {
            var now = clock.instant();
            // Only the newest link works, so an older email that leaked cannot be used anymore.
            invalidateOpenTokens(user.getId(), now);

            var token = SecureTokens.generate();
            var saved = tokens.save(
                    new PasswordResetToken(user.getId(), SecureTokens.hash(token), now.plus(TOKEN_VALIDITY)));
            events.publishEvent(new PasswordResetLinkRequested(saved.getId(), user.getEmail(), token));
        });
    }

    @Transactional
    void resetPassword(String token, String password) {
        var now = clock.instant();
        var resetToken = tokens.findByTokenHash(SecureTokens.hash(token))
                .filter(candidate -> candidate.isUsable(now))
                .orElseThrow(InvalidTokenException::new);
        var user = users.findById(resetToken.getUserId()).orElseThrow(InvalidTokenException::new);

        user.changePassword(passwordEncoder.encode(password));
        invalidateOpenTokens(user.getId(), now);
        // Whoever knew the old password may still be logged in, so every session ends (ADR 0006).
        sessions.endAll(user.getId());
        // Tells the owner if someone else got hold of a reset link (OWASP Forgot Password Cheat Sheet).
        events.publishEvent(new PasswordChangedMailRequested(user.getId(), user.getEmail()));
    }

    private void invalidateOpenTokens(UUID userId, Instant now) {
        tokens.findAllByUserIdAndUsedAtIsNull(userId).forEach(token -> token.markUsed(now));
    }
}
