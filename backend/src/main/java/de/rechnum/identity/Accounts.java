package de.rechnum.identity;

import java.util.Collection;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** User accounts as other modules see them: by id, email and name, never with their password. */
@Service
public class Accounts {

    private final UserRepository users;
    private final PasswordEncoder passwordEncoder;

    Accounts(UserRepository users, PasswordEncoder passwordEncoder) {
        this.users = users;
        this.passwordEncoder = passwordEncoder;
    }

    /** The account of an email address, in any letter case. */
    @Transactional(readOnly = true)
    public Optional<UUID> findByEmail(String email) {
        return users.findByEmail(EmailAddresses.normalize(email)).map(User::getId);
    }

    /** The normalized email address of an existing account. */
    @Transactional(readOnly = true)
    public String emailOf(UUID userId) {
        return users.findById(userId)
                .map(User::getEmail)
                .orElseThrow(() -> new IllegalArgumentException("No account " + userId));
    }

    /** How existing accounts are shown, by account: the normalized email address and the name. */
    @Transactional(readOnly = true)
    public Map<UUID, Profile> profilesOf(Collection<UUID> userIds) {
        return users.findAllById(userIds).stream()
                .collect(Collectors.toMap(User::getId, user -> new Profile(user.getEmail(), user.getName())));
    }

    /**
     * Creates an account for an email address whose owner the caller has verified, for example through a link sent to
     * it (ADR 0008). The password must follow the rules of {@link NewPassword}. A concurrent account for the same email
     * fails with a {@link org.springframework.dao.DataIntegrityViolationException} on commit.
     */
    @Transactional
    public UUID createVerified(String email, String password, PersonName name) {
        return users.save(new User(EmailAddresses.normalize(email), passwordEncoder.encode(password), name))
                .getId();
    }

    /** An account as other modules show it. */
    public record Profile(String email, PersonName name) {}
}
