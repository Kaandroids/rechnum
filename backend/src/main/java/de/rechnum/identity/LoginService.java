package de.rechnum.identity;

import de.rechnum.identity.SessionService.IssuedTokens;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

@Service
class LoginService {

    private final UserRepository users;
    private final SessionService sessions;
    private final PasswordEncoder passwordEncoder;

    // Unknown emails are checked against this hash, so that a login takes as long as for an existing
    // account and the response time does not reveal which emails have accounts (ADR 0006).
    private final String unknownUserPasswordHash;

    LoginService(UserRepository users, SessionService sessions, PasswordEncoder passwordEncoder) {
        this.users = users;
        this.sessions = sessions;
        this.passwordEncoder = passwordEncoder;
        this.unknownUserPasswordHash = passwordEncoder.encode(SecureTokens.generate());
    }

    // Not transactional: the slow password check must not hold a database connection.
    IssuedTokens login(String email, String password) {
        var user = users.findByEmail(EmailAddresses.normalize(email));
        var passwordHash = user.map(User::getPasswordHash).orElse(unknownUserPasswordHash);
        if (!passwordEncoder.matches(password, passwordHash) || user.isEmpty()) {
            throw new InvalidCredentialsException();
        }
        return sessions.start(user.get().getId());
    }
}
