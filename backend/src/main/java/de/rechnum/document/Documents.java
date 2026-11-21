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

    /** Whether the document is in the trash; empty if the organization has no such document. */
    public Optional<Boolean> inTrash(UUID documentId) {
        return documents.findById(documentId).map(document -> document.getDiscardedAt() != null);
    }
}
