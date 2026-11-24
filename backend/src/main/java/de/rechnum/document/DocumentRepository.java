package de.rechnum.document;

import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

// Only the current organization's documents: Hibernate filters by its tenant, and row-level security too (ADR 0020).
interface DocumentRepository extends JpaRepository<Document, UUID> {

    /** The document, held until the transaction ends: a decision about it at the same moment waits for it. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select d from Document d where d.id = :id")
    Optional<Document> findAndHoldById(UUID id);

    /**
     * Whether the document's invoice is checked (ADR 0046). Named by organization, though row-level security lets no
     * other organization's row through: a native query passes the tenant filter by, so both layers (ADR 0020), from the
     * view the invoice module publishes: such a document is neither put in the trash nor deleted. Read in a new
     * statement, so it sees a check committed while the caller waited for the document.
     */
    @Query(value = """
                    select exists (select 1 from invoice_standing
                                   where tenant_id = :organizationId and document_id = :id and checked)""", nativeQuery = true)
    boolean invoiceChecked(UUID organizationId, UUID id);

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
