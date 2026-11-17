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
import org.springframework.transaction.support.TransactionTemplate;

/**
 * What a person decides about a document before it is released (ADR 0031): discarding it to the trash, restoring it,
 * keeping a possible duplicate. Each change and its audit entry are committed together (ADR 0016).
 */
@Service
class DocumentDecisions {

    private final DocumentRepository documents;
    private final Duplicates duplicates;
    private final DocumentFiles files;
    private final CurrentMember member;
    private final TransactionTemplate transaction;
    private final ApplicationEventPublisher events;
    private final Clock clock;

    DocumentDecisions(
            DocumentRepository documents,
            Duplicates duplicates,
            DocumentFiles files,
            CurrentMember member,
            TransactionTemplate transaction,
            ApplicationEventPublisher events,
            Clock clock) {
        this.documents = documents;
        this.duplicates = duplicates;
        this.files = files;
        this.member = member;
        this.transaction = transaction;
        this.events = events;
        this.clock = clock;
    }

    @Transactional
    DocumentResponse discard(UUID userId, UUID documentId) {
        var document = find(documentId);
        document.discard(clock.instant(), userId);
        return recorded(userId, document, "document.discarded", Map.of("fileName", document.getFileName()));
    }

    @Transactional
    DocumentResponse restore(UUID userId, UUID documentId) {
        var document = find(documentId);
        document.requireInTrash();
        // Looked up only when it will be used, since it holds up uploads of the same file until the commit.
        var original = document.comparedOnRestore()
                ? duplicates.lockAndFindOriginal(member.organizationId(), document.getSha256(), documentId)
                : null;
        var marked = document.restore(original);
        var values = new LinkedHashMap<String, Object>();
        values.put("fileName", document.getFileName());
        if (marked != null) {
            values.put("duplicateOf", marked);
        }
        return recorded(userId, document, "document.restored", values);
    }

    @Transactional
    DocumentResponse keep(UUID userId, UUID documentId) {
        var document = find(documentId);
        document.keep();
        return recorded(userId, document, "document.kept", Map.of("fileName", document.getFileName()));
    }

    /**
     * Deletes a document in the trash for good (ADR 0030, ADR 0031): its row with its audit entry first, which keeps
     * its name, size and hash, so it stays traceable that it existed and who deleted it (GoBD); then its file. A file
     * left behind when that fails is removed by the cleanup of files without a row.
     */
    void delete(UUID userId, UUID documentId) {
        var organizationId = member.organizationId();
        transaction.executeWithoutResult(status -> {
            var document = find(documentId);
            document.requireInTrash();
            var copies = documents.findAllByDuplicateOf(documentId);
            for (var copy : copies) {
                // A copy cannot be compared with a document that is gone: its doubt is cleared, and recorded.
                if (copy.originalDeleted()) {
                    recorded(
                            userId,
                            copy,
                            "document.doubt_cleared",
                            Map.of("fileName", copy.getFileName(), "deletedOriginal", documentId));
                }
            }
            var values = new LinkedHashMap<String, Object>();
            values.put("fileName", document.getFileName());
            values.put("size", document.getSizeBytes());
            values.put("sha256", document.getSha256());
            if (!copies.isEmpty()) {
                values.put("copies", copies.stream().map(Document::getId).toList());
            }
            documents.delete(document);
            documents.flush();
            events.publishEvent(new AuditEvent(
                    organizationId,
                    userId,
                    member.role(),
                    "document.deleted",
                    new AuditEvent.Target("document", documentId),
                    values,
                    null));
        });
        files.delete(organizationId, documentId);
    }

    private Document find(UUID documentId) {
        return documents.findById(documentId).orElseThrow(DocumentNotFoundException::new);
    }

    private DocumentResponse recorded(UUID userId, Document document, String action, Map<String, ?> values) {
        try {
            documents.saveAndFlush(document);
        } catch (OptimisticLockingFailureException e) {
            // Someone else changed the document in the moment between reading and writing it; their change stands. A
            // decision made on an older look at the document is not caught here: each one checks the state it acts on.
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
