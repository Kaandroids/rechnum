package de.rechnum.document;

import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

// Only the current organization's documents: Hibernate filters by its tenant, and row-level security too (ADR 0020).
interface DocumentRepository extends JpaRepository<Document, UUID> {

    /** The earliest other document with exactly these bytes that is not in the trash (ADR 0031). */
    Optional<Document> findFirstBySha256AndDiscardedAtIsNullAndIdNotOrderByUploadedAt(String sha256, UUID except);
}
