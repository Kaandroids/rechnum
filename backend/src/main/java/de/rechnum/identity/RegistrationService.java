package de.rechnum.identity;

import de.rechnum.identity.IdentityMailEvents.AlreadyRegisteredMailRequested;
import de.rechnum.identity.IdentityMailEvents.RegistrationLinkRequested;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Email-first registration (ADR 0008): the password is chosen only after following the emailed link, so nobody can
 * create an account with a password for an address they do not control.
 */
@Service
class RegistrationService {

    // The link only proves mailbox ownership, so a long validity costs little security (ADR 0006).
    static final Duration TOKEN_VALIDITY = Duration.ofHours(24);

    private final UserRepository users;
    private final RegistrationTokenRepository tokens;
    private final PasswordEncoder passwordEncoder;
    private final ApplicationEventPublisher events;
    private final Clock clock;

    RegistrationService(
            UserRepository users,
            RegistrationTokenRepository tokens,
            PasswordEncoder passwordEncoder,
            ApplicationEventPublisher events,
            Clock clock) {
        this.users = users;
        this.tokens = tokens;
        this.passwordEncoder = passwordEncoder;
        this.events = events;
        this.clock = clock;
    }

    /**
     * Sends a registration link, or a notice if the email already has an account. Callers get the same result either
     * way, so registration cannot be used to find out which emails have accounts. Calling it again resends the link.
     */
    @Transactional
    void register(String email) {
        var normalizedEmail = EmailAddresses.normalize(email);
        users.findByEmail(normalizedEmail)
                .ifPresentOrElse(
                        user -> events.publishEvent(new AlreadyRegisteredMailRequested(user.getId(), user.getEmail())),
                        () -> sendRegistrationLink(normalizedEmail));
    }

    /** Creates the account and returns its id. */
    @Transactional
    UUID completeRegistration(String token, String password, PersonName name) {
        var now = clock.instant();
        var registrationToken = tokens.findByTokenHash(SecureTokens.hash(token))
                .filter(candidate -> candidate.isUsable(now))
                .orElseThrow(InvalidTokenException::new);
        var email = registrationToken.getEmail();
        if (users.findByEmail(email).isPresent()) {
            throw new InvalidTokenException();
        }

        var user = users.save(new User(email, passwordEncoder.encode(password), name));
        invalidateOpenTokens(email, now);
        return user.getId();
    }

    private void sendRegistrationLink(String email) {
        var now = clock.instant();
        // Only the newest link works, so an older email that leaked cannot be used anymore.
        invalidateOpenTokens(email, now);

        var token = SecureTokens.generate();
        var saved = tokens.save(new RegistrationToken(email, SecureTokens.hash(token), now.plus(TOKEN_VALIDITY)));
        events.publishEvent(new RegistrationLinkRequested(saved.getId(), email, token));
    }

    private void invalidateOpenTokens(String email, Instant now) {
        tokens.findAllByEmailAndUsedAtIsNull(email).forEach(token -> token.markUsed(now));
    }
}
