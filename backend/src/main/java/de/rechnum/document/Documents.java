package de.rechnum.document;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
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

    /**
     * Holds the document until the caller's transaction ends, before the analysis ends its run. A decision about the
     * document, such as a discard, holds it before the run too, so the two wait for each other instead of each holding
     * what the other needs.
     *
     * @return whether the document is still there
     */
    public boolean holdForAnalysis(UUID organizationId, UUID documentId) {
        // Named, though row-level security lets no other organization's row through: both layers (ADR 0020).
        return jdbc.sql("select id from documents where tenant_id = ? and id = ? for no key update")
                .params(organizationId, documentId)
                .query(UUID.class)
                .optional()
                .isPresent();
    }

    /**
     * Records what the analysis made of the document (ADR 0043): it asks for a person's action for the reason given, or
     * no longer does once a later run let it through. In the caller's transaction and in the organization row-level
     * security is set to there, as the analysis works outside requests; hold the document first.
     *
     * @param reason why it needs action, or null if it does not
     */
    public void analysed(UUID organizationId, UUID documentId, @Nullable DocumentActionReason reason) {
        jdbc.sql("update documents set action_reason = ? where tenant_id = ? and id = ?")
                .params(reason == null ? null : reason.name(), organizationId, documentId)
                .update();
    }

    /** @param inDoubt whether it is in doubt as an exact copy of another document */
    public record Standing(boolean inTrash, boolean inDoubt) {}
}
