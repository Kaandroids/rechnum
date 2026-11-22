package de.rechnum.document;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** What other modules may ask about the documents of the current organization. */
@Component
public class Documents {

    private final DocumentRepository documents;
    private final JdbcClient jdbc;

    Documents(DocumentRepository documents, JdbcClient jdbc) {
        this.documents = documents;
        this.jdbc = jdbc;
    }

    /**
     * Where the document stands; empty if the organization has no such document. The document is held until the
     * caller's transaction ends, so what the caller does on this answer cannot be overtaken by a decision about the
     * document at the same moment: discarding it waits, and then sees what the caller did.
     */
    public Optional<Standing> hold(UUID documentId) {
        return documents
                .findAndHoldById(documentId)
                .map(document -> new Standing(
                        document.getDiscardedAt() != null, document.getState() == DocumentState.NEEDS_ATTENTION));
    }

    /**
     * When the document arrived; empty if there is no such document. Read in the caller's transaction and in the
     * organization row-level security is set to there, so work outside a request, such as the analysis, can ask too.
     */
    public Optional<Instant> arrivedAt(UUID documentId) {
        return jdbc.sql("select uploaded_at from documents where id = ?")
                .param(documentId)
                .query(OffsetDateTime.class)
                .optional()
                .map(OffsetDateTime::toInstant);
    }

    /** @param inDoubt whether it is in doubt as an exact copy of another document */
    public record Standing(boolean inTrash, boolean inDoubt) {}
}
