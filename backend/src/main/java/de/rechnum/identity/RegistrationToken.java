package de.rechnum.identity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.time.Instant;

@Entity
@Table(name = "registration_tokens")
class RegistrationToken extends SingleUseToken {

    @Column(nullable = false, updatable = false)
    private String email;

    protected RegistrationToken() {}

    RegistrationToken(String email, String tokenHash, Instant expiresAt) {
        super(tokenHash, expiresAt);
        this.email = email;
    }

    String getEmail() {
        return email;
    }
}
