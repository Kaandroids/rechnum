package de.rechnum.document;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

// Only the current organization's documents: Hibernate filters by its tenant, and row-level security too (ADR 0020).
interface DocumentRepository extends JpaRepository<Document, UUID> {

    /**
     * The earliest other document with exactly these bytes that is not in the trash (ADR 0031), leaving out the copies
     * already taken for copies of {@code document}, so a restored original never becomes a copy of its own copy.
     */
    @Query("""
            select d from Document d
            where d.sha256 = :sha256 and d.discardedAt is null and d.id <> :document
              and (d.duplicateOf is null or d.duplicateOf <> :document)
            order by d.uploadedAt, d.id
            limit 1""")
    Optional<Document> findOriginal(String sha256, UUID document);

    /** The documents taken for copies of this one. */
    List<Document> findAllByDuplicateOf(UUID original);
}
