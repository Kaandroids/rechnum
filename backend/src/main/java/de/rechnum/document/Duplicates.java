package de.rechnum.document;

import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** Finds the document a file is an exact copy of (ADR 0031). */
@Component
class Duplicates {

    private final JdbcClient jdbc;
    private final DocumentRepository documents;

    Duplicates(JdbcClient jdbc, DocumentRepository documents) {
        this.jdbc = jdbc;
        this.documents = documents;
    }

    /**
     * The earliest other document of the organization with exactly these bytes, not in the trash. Takes a lock held
     * until the transaction ends, so two documents with the same bytes taken in or restored at once cannot both miss
     * the other. Per file, not the organization's audit lock: that is taken last, after the rows (AuditLog), and only
     * copies of one file wait for each other.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    @Nullable
    UUID lockAndFindOriginal(UUID organizationId, String sha256, UUID except) {
        jdbc.sql("select pg_advisory_xact_lock(hashtextextended('document:' || ? || ':' || ?, 0))")
                .params(organizationId.toString(), sha256)
                .query()
                .singleValue();
        return documents
                .findFirstBySha256AndDiscardedAtIsNullAndIdNotOrderByUploadedAt(sha256, except)
                .map(Document::getId)
                .orElse(null);
    }
}
