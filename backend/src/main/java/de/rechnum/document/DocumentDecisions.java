package de.rechnum.document;

import de.rechnum.audit.AuditEvent;
import de.rechnum.organization.CurrentMember;
import java.time.Clock;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * What a person decides about a document before it is released (ADR 0031): discarding it to the trash, restoring it,
 * keeping a possible duplicate. Each change and its audit entry are committed together (ADR 0016).
 */
@Service
class DocumentDecisions {

    private final DocumentRepository documents;
    private final Duplicates duplicates;
    private final CurrentMember member;
    private final ApplicationEventPublisher events;
    private final Clock clock;

    DocumentDecisions(
            DocumentRepository documents,
            Duplicates duplicates,
            CurrentMember member,
            ApplicationEventPublisher events,
            Clock clock) {
        this.documents = documents;
        this.duplicates = duplicates;
        this.member = member;
        this.events = events;
        this.clock = clock;
    }

    @Transactional
    DocumentResponse discard(UUID userId, UUID documentId) {
        var document = find(documentId);
        document.discard(clock.instant());
        return recorded(userId, document, "document.discarded", Map.of("fileName", document.getFileName()));
    }

    @Transactional
    DocumentResponse restore(UUID userId, UUID documentId) {
        var document = find(documentId);
        var copyOf = duplicates.lockAndFindOriginal(member.organizationId(), document.getSha256(), documentId);
        var before = document.getDuplicateOf();
        document.restore(copyOf);
        var values = new LinkedHashMap<String, Object>();
        values.put("fileName", document.getFileName());
        if (document.getDuplicateOf() != null && before == null) {
            values.put("duplicateOf", document.getDuplicateOf());
        }
        return recorded(userId, document, "document.restored", values);
    }

    @Transactional
    DocumentResponse keep(UUID userId, UUID documentId) {
        var document = find(documentId);
        document.keep();
        return recorded(userId, document, "document.kept", Map.of("fileName", document.getFileName()));
    }

    private Document find(UUID documentId) {
        return documents.findById(documentId).orElseThrow(DocumentNotFoundException::new);
    }

    private DocumentResponse recorded(UUID userId, Document document, String action, Map<String, ?> values) {
        try {
            documents.saveAndFlush(document);
        } catch (OptimisticLockingFailureException e) {
            // Someone else changed the document since it was read; their change stands.
            throw new DocumentStateException("Changed by someone else meanwhile");
        }
        events.publishEvent(new AuditEvent(
                member.organizationId(),
                userId,
                member.role(),
                action,
                new AuditEvent.Target("document", document.getId()),
                null,
                values));
        return DocumentResponse.of(document);
    }
}
