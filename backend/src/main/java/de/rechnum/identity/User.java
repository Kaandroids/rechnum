package de.rechnum.identity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.util.UUID;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;
import org.hibernate.annotations.UuidGenerator;
import org.jspecify.annotations.Nullable;

@Entity
@Table(name = "users")
class User {

    @Id
    @UuidGenerator(style = UuidGenerator.Style.VERSION_7)
    private UUID id;

    @Column(nullable = false, updatable = false)
    private String email;

    @Column(nullable = false)
    private String passwordHash;

    private @Nullable String firstName;

    private @Nullable String lastName;

    @CreationTimestamp
    @Column(nullable = false, updatable = false)
    private Instant createdAt;

    @UpdateTimestamp
    @Column(nullable = false)
    private Instant updatedAt;

    @Version
    private long version;

    protected User() {}

    User(String email, String passwordHash) {
        this(email, passwordHash, PersonName.NONE);
    }

    User(String email, String passwordHash, PersonName name) {
        this.email = email;
        this.passwordHash = passwordHash;
        this.firstName = name.firstName();
        this.lastName = name.lastName();
    }

    UUID getId() {
        return id;
    }

    String getEmail() {
        return email;
    }

    PersonName getName() {
        return new PersonName(firstName, lastName);
    }

    String getPasswordHash() {
        return passwordHash;
    }

    void changePassword(String newPasswordHash) {
        passwordHash = newPasswordHash;
    }
}
