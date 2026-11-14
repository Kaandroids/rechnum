package de.rechnum.identity;

import de.rechnum.identity.IdentityMailEvents.AlreadyRegisteredMailRequested;
import de.rechnum.identity.IdentityMailEvents.RegistrationLinkRequested;
import de.rechnum.identity.SessionService.IssuedTokens;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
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
    private final SessionService sessions;
    private final PasswordEncoder passwordEncoder;
    private final ApplicationEventPublisher events;
    private final Clock clock;

    RegistrationService(
            UserRepository users,
            RegistrationTokenRepository tokens,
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

    /**
     * The address a link creates the account for. Shown before the password is chosen, because completing signs the
     * user in: someone sent a link to another person's mailbox would otherwise work in that person's account unawares.
     */
    // Not read-only: the token lookup locks the row against a concurrent completion.
    @Transactional
    String emailFor(String token) {
        return usableToken(token, clock.instant()).getEmail();
    }

    /** Signs the new user in as well (#219): the password was chosen just now, so asking for it again adds nothing. */
    @Transactional
    IssuedTokens completeRegistration(String token, String password, PersonName name) {
        var now = clock.instant();
        var email = usableToken(token, now).getEmail();
        if (users.findByEmail(email).isPresent()) {
            throw new InvalidTokenException();
        }

        // Flushed now, not at commit: an account a concurrent request created first fails here,
        // before a session is started, and the account and its session are kept or lost together.
        var user = users.saveAndFlush(new User(email, passwordEncoder.encode(password), name));
        invalidateOpenTokens(email, now);
        return sessions.start(user.getId());
    }

    private RegistrationToken usableToken(String token, Instant now) {
        return tokens.findByTokenHash(SecureTokens.hash(token))
                .filter(candidate -> candidate.isUsable(now))
                .orElseThrow(InvalidTokenException::new);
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
