package de.rechnum.organization;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.util.UUID;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;
import org.hibernate.annotations.UuidGenerator;
import org.jspecify.annotations.Nullable;

/**
 * An invitation of an email address to join an organization with a role. It is open until it is accepted, declined or
 * revoked; its link works only while it is open and not expired.
 */
@Entity
@Table(name = "invitations")
class Invitation {

    @Id
    @UuidGenerator(style = UuidGenerator.Style.VERSION_7)
    private UUID id;

    // No @TenantId: the invitee reads it through their link before they belong to the organization. Row-level
    // security isolates it instead (ADR 0020).
    @Column(nullable = false, updatable = false)
    private UUID tenantId;

    @Column(nullable = false, updatable = false)
    private String email;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private Role role;

    @Column(nullable = false)
    private UUID invitedBy;

    @Column(nullable = false)
    private String tokenHash;

    @Column(nullable = false)
    private Instant expiresAt;

    private Instant acceptedAt;

    private Instant declinedAt;

    private Instant revokedAt;

    @CreationTimestamp
    @Column(nullable = false, updatable = false)
    private Instant createdAt;

    @UpdateTimestamp
    @Column(nullable = false)
    private Instant updatedAt;

    @Version
    private long version;

    protected Invitation() {}

    Invitation(UUID tenantId, String email, Role role, UUID invitedBy, String tokenHash, Instant expiresAt) {
        this.tenantId = tenantId;
        this.email = email;
        this.role = role;
        this.invitedBy = invitedBy;
        this.tokenHash = tokenHash;
        this.expiresAt = expiresAt;
    }

    UUID getId() {
        return id;
    }

    UUID getTenantId() {
        return tenantId;
    }

    String getEmail() {
        return email;
    }

    Role getRole() {
        return role;
    }

    UUID getInvitedBy() {
        return invitedBy;
    }

    Instant getExpiresAt() {
        return expiresAt;
    }

    @Nullable
    Instant getDeclinedAt() {
        return declinedAt;
    }

    Instant getCreatedAt() {
        return createdAt;
    }

    boolean isUsable(Instant now) {
        return acceptedAt == null && declinedAt == null && revokedAt == null && now.isBefore(expiresAt);
    }

    // Inviting again replaces the link, so a link from an older email stops working.
    void renew(Role role, UUID invitedBy, String tokenHash, Instant expiresAt) {
        this.role = role;
        this.invitedBy = invitedBy;
        this.tokenHash = tokenHash;
        this.expiresAt = expiresAt;
    }

    void accept(Instant at) {
        acceptedAt = at;
    }

    void decline(Instant at) {
        declinedAt = at;
    }

    void revoke(Instant at) {
        revokedAt = at;
    }
}
