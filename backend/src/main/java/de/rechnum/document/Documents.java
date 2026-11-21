package de.rechnum.document;

import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;

/** What other modules may ask about the documents of the current organization. */
@Component
public class Documents {

    private final DocumentRepository documents;

    Documents(DocumentRepository documents) {
        this.documents = documents;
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

    /** @param inDoubt whether it is in doubt as an exact copy of another document */
    public record Standing(boolean inTrash, boolean inDoubt) {}
}
