package de.rechnum.identity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "password_reset_tokens")
class PasswordResetToken extends SingleUseToken {

    @Column(nullable = false, updatable = false)
    private UUID userId;

    protected PasswordResetToken() {}

    PasswordResetToken(UUID userId, String tokenHash, Instant expiresAt) {
        super(tokenHash, expiresAt);
        this.userId = userId;
    }

    UUID getUserId() {
        return userId;
    }
}
