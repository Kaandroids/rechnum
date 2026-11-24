package de.rechnum.document;

import de.rechnum.audit.AuditEvent;
import de.rechnum.organization.CurrentMember;
import java.time.Clock;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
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

    private static final Logger log = LoggerFactory.getLogger(DocumentDecisions.class);

    private final DocumentRepository documents;
    private final Duplicates duplicates;
    private final DocumentFiles files;
    private final DocumentFileTasks tasks;
    private final CurrentMember member;
    private final TransactionTemplate transaction;
    private final ApplicationEventPublisher events;
    private final Clock clock;

    DocumentDecisions(
            DocumentRepository documents,
            Duplicates duplicates,
            DocumentFiles files,
            DocumentFileTasks tasks,
            CurrentMember member,
            TransactionTemplate transaction,
            ApplicationEventPublisher events,
            Clock clock) {
        this.documents = documents;
        this.duplicates = duplicates;
        this.files = files;
        this.tasks = tasks;
        this.member = member;
        this.transaction = transaction;
        this.events = events;
        this.clock = clock;
    }

    @Transactional
    DocumentResponse discard(UUID userId, UUID documentId) {
        var document = find(documentId);
        document.discard(clock.instant(), userId);
        // Written first: a check of its invoice holds the document, so this waits for one being made and then sees
        // it, or one made after finds the document in the trash (ADR 0046).
        save(document);
        requireNoCheckedInvoice(documentId);
        return recorded(
                userId,
                document,
                "document.discarded",
                Map.of("fileName", document.getFileName()),
                new DocumentDiscarded(member.organizationId(), documentId));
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
        return recorded(
                userId,
                document,
                "document.restored",
                values,
                new DocumentRestored(
                        member.organizationId(), documentId, document.getState() == DocumentState.NEEDS_ATTENTION));
    }

    @Transactional
    DocumentResponse keep(UUID userId, UUID documentId) {
        var document = find(documentId);
        document.keep();
        return recorded(
                userId,
                document,
                "document.kept",
                Map.of("fileName", document.getFileName()),
                new DocumentDoubtCleared(member.organizationId(), documentId, false));
    }

    /**
     * Deletes a document in the trash for good (ADR 0030, ADR 0031): its row with its audit entry first, which keeps
     * its name, size and hash, so it stays traceable that it existed and who deleted it (GoBD); then its file. A file
     * that cannot be deleted at once is deleted later by its task (DocumentFileTasks).
     */
    void delete(UUID userId, UUID documentId) {
        var organizationId = member.organizationId();
        transaction.executeWithoutResult(status -> {
            var document = find(documentId);
            document.requireInTrash();
            // A document in the trash has no checked invoice, unless it was restored and checked meanwhile: then its
            // version changed, and deleting it below fails.
            requireNoCheckedInvoice(documentId);
            var copies = documents.findAllByDuplicateOf(documentId);
            for (var copy : copies) {
                // A copy cannot be compared with a document that is gone: its doubt is cleared, and recorded.
                if (copy.originalDeleted()) {
                    recorded(
                            userId,
                            copy,
                            "document.doubt_cleared",
                            Map.of("fileName", copy.getFileName(), "deletedOriginal", documentId),
                            new DocumentDoubtCleared(organizationId, copy.getId(), copy.getDiscardedAt() != null));
                }
            }
            var values = new LinkedHashMap<String, Object>();
            values.put("fileName", document.getFileName());
            values.put("size", document.getSizeBytes());
            values.put("sha256", document.getSha256());
            if (!copies.isEmpty()) {
                values.put("copies", copies.stream().map(Document::getId).toList());
            }
            try {
                documents.delete(document);
                documents.flush();
            } catch (OptimisticLockingFailureException e) {
                // Restored or deleted by someone else at the same moment, such as a second click.
                throw new DocumentStateException("Changed by someone else meanwhile");
            }
            // After the row is gone, so only the deletion that won takes the task.
            tasks.deleting(organizationId, documentId);
            events.publishEvent(new AuditEvent(
                    organizationId,
                    userId,
                    member.role(),
                    "document.deleted",
                    new AuditEvent.Target("document", documentId),
                    values,
                    null));
        });
        try {
            files.delete(organizationId, documentId);
            tasks.deleted(documentId);
        } catch (RuntimeException e) {
            // The deletion is done and recorded; its task deletes the file later. Ids only: the file's name is the
            // customer's.
            log.error("Could not delete the file of document {} yet", documentId, e);
        }
    }

    /**
     * A checked invoice and its document stay as they are until the check is taken back (ADR 0046): GoBD asks that what
     * was checked can be shown later as it was.
     */
    private void requireNoCheckedInvoice(UUID documentId) {
        if (documents.invoiceChecked(member.organizationId(), documentId)) {
            throw new DocumentStateException("Its invoice is checked");
        }
    }

    private Document find(UUID documentId) {
        return documents.findById(documentId).orElseThrow(DocumentNotFoundException::new);
    }

    /**
     * @param change published for the modules that work on documents, before the audit entry: what they change is
     *     locked before the organization's audit chain, as every transaction does it (AuditLog)
     */
    private DocumentResponse recorded(
            UUID userId, Document document, String action, Map<String, ?> values, Object change) {
        save(document);
        events.publishEvent(change);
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

    private void save(Document document) {
        try {
            documents.saveAndFlush(document);
        } catch (OptimisticLockingFailureException e) {
            // Someone else changed the document in the moment between reading and writing it; their change stands. A
            // decision made on an older look at the document is not caught here: each one checks the state it acts on.
            throw new DocumentStateException("Changed by someone else meanwhile");
        }
    }
}
