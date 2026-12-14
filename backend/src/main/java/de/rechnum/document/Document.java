package de.rechnum.document;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.TenantId;
import org.hibernate.annotations.UpdateTimestamp;
import org.jspecify.annotations.Nullable;

/**
 * A document taken in, as far as rechnum knows it; its file is in Cloud Storage under the same id (ADR 0030). What was
 * recorded when it arrived never changes (ADR 0016), and the database refuses to change it too.
 */
@Entity
@Table(name = "documents")
class Document {

    // Chosen before the file is stored, since the file is named by it.
    @Id
    private UUID id;

    @TenantId
    @Column(nullable = false, updatable = false)
    private UUID tenantId;

    @Column(nullable = false, updatable = false)
    private String fileName;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, updatable = false)
    private DocumentKind kind;

    @Column(nullable = false, updatable = false)
    private long sizeBytes;

    @Column(nullable = false, updatable = false)
    private String sha256;

    @Column(updatable = false)
    private @Nullable UUID uploadedBy;

    @Column(nullable = false, updatable = false)
    private Instant uploadedAt;

    @Column(nullable = false, updatable = false)
    private Instant retentionEndsAt;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private DocumentState state;

    private @Nullable UUID duplicateOf;

    private @Nullable Instant discardedAt;

    private @Nullable UUID discardedBy;

    // Written by the analysis alone (Documents.analysed), never by saving the document: a decision about it made at
    // the same moment would otherwise write back what it had read before.
    @Enumerated(EnumType.STRING)
    @Column(insertable = false, updatable = false)
    private @Nullable DocumentActionReason actionReason;

    @CreationTimestamp
    @Column(nullable = false, updatable = false)
    private Instant createdAt;

    @UpdateTimestamp
    @Column(nullable = false)
    private Instant updatedAt;

    // A wrapper, so a document with its id already chosen still counts as new until it is saved.
    @Version
    private @Nullable Long version;

    protected Document() {}

    Document(
            UUID id,
            String fileName,
            DocumentKind kind,
            long sizeBytes,
            String sha256,
            UUID uploadedBy,
            Instant uploadedAt,
            @Nullable UUID duplicateOf) {
        this.id = id;
        this.fileName = fileName;
        this.kind = kind;
        this.sizeBytes = sizeBytes;
        this.sha256 = sha256;
        this.uploadedBy = uploadedBy;
        // As precise as the database keeps it, so the document shows the same time before and after it is stored.
        this.uploadedAt = uploadedAt.truncatedTo(ChronoUnit.MICROS);
        this.retentionEndsAt = RetentionPeriod.end(this.uploadedAt);
        // An exact copy is taken in, never refused: the person decides whether it is the same invoice (ADR 0031).
        this.state = duplicateOf == null ? DocumentState.RECEIVED : DocumentState.NEEDS_ATTENTION;
        this.duplicateOf = duplicateOf;
    }

    /** Into the trash, from any state before the release (ADR 0031); its state is kept for a restore. */
    void discard(Instant now, UUID by) {
        if (discardedAt != null) {
            throw new DocumentStateException("Already in the trash");
        }
        discardedAt = now;
        discardedBy = by;
    }

    /** Whether a restore compares it with the others: only one never taken for a copy, nor kept as its own. */
    boolean comparedOnRestore() {
        return duplicateOf == null;
    }

    /**
     * Back from the trash to the state it had; marked as a possible duplicate of {@code original} if it is compared on
     * restore and an exact copy was found.
     *
     * @return the original it is now marked against, if any
     */
    @Nullable
    UUID restore(@Nullable UUID original) {
        requireInTrash();
        discardedAt = null;
        discardedBy = null;
        if (original != null && comparedOnRestore()) {
            duplicateOf = original;
            state = DocumentState.NEEDS_ATTENTION;
            return original;
        }
        return null;
    }

    void requireInTrash() {
        if (discardedAt == null) {
            throw new DocumentStateException("Not in the trash");
        }
    }

    /**
     * A possible duplicate kept as a document of its own: the doubt is cleared, and which document it was taken for a
     * copy of stays recorded.
     */
    void keep() {
        if (discardedAt != null || state != DocumentState.NEEDS_ATTENTION) {
            throw new DocumentStateException("Nothing in doubt to keep");
        }
        state = DocumentState.RECEIVED;
    }

    /**
     * Clears the doubt of a copy whose original is deleted for good: there is nothing left to compare it with. Which
     * document it was taken for a copy of is cleared by the database with the original, and the deletion's audit entry
     * names its copies.
     *
     * @return whether it was in doubt
     */
    boolean originalDeleted() {
        if (state != DocumentState.NEEDS_ATTENTION) {
            return false;
        }
        state = DocumentState.RECEIVED;
        return true;
    }

    UUID getId() {
        return id;
    }

    DocumentKind getKind() {
        return kind;
    }

    String getFileName() {
        return fileName;
    }

    long getSizeBytes() {
        return sizeBytes;
    }

    String getSha256() {
        return sha256;
    }

    Instant getUploadedAt() {
        return uploadedAt;
    }

    DocumentState getState() {
        return state;
    }

    @Nullable
    UUID getDuplicateOf() {
        return duplicateOf;
    }

    @Nullable
    Instant getDiscardedAt() {
        return discardedAt;
    }

    @Nullable
    DocumentActionReason getActionReason() {
        return actionReason;
    }
}
