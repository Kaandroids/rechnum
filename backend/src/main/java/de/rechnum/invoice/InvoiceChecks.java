package de.rechnum.invoice;

import de.rechnum.audit.AuditEvent;
import de.rechnum.document.Documents;
import de.rechnum.organization.CurrentMember;
import java.util.Map;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * A person's check of an invoice (ADR 0046): while it stands, the invoice is read-only and its document stays out of
 * the trash. It is taken back until the invoice is released.
 */
@Component
class InvoiceChecks {

    private final JdbcClient jdbc;
    private final Documents documents;
    private final CurrentMember member;
    private final ApplicationEventPublisher events;

    InvoiceChecks(JdbcClient jdbc, Documents documents, CurrentMember member, ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.documents = documents;
        this.member = member;
        this.events = events;
    }

    /**
     * @throws InvoiceNotFoundException if the organization has no such invoice outside the trash
     * @throws InvoiceCheckedException if it is checked already
     */
    @Transactional
    void check(UUID invoiceId, UUID userId) {
        var documentId = documentOf(invoiceId);
        // The document first, as a discard holds it: a discard at the same moment waits and then sees the check, or
        // was done before and the document is in the trash now.
        var standing = documents.hold(documentId).orElseThrow(InvoiceNotFoundException::new);
        if (standing.inTrash()) {
            throw new InvoiceNotFoundException();
        }
        var checked =
                jdbc.sql("""
                        update invoices set checked_at = now(), checked_by = ?, updated_at = now()
                        where tenant_id = ? and id = ? and checked_at is null""").params(userId, member.organizationId(), invoiceId).update();
        if (checked == 0) {
            throw new InvoiceCheckedException("The invoice is checked already");
        }
        recorded(invoiceId, userId, "invoice.checked", false);
        events.publishEvent(new InvoiceChanged(member.organizationId(), documentId));
    }

    /**
     * @throws InvoiceNotFoundException if the organization has no such invoice outside the trash
     * @throws InvoiceCheckedException if it is not checked
     */
    @Transactional
    void withdraw(UUID invoiceId, UUID userId) {
        var documentId = documentOf(invoiceId);
        var withdrawn = jdbc.sql("""
                        update invoices set checked_at = null, checked_by = null, updated_at = now()
                        where tenant_id = ? and id = ? and checked_at is not null""").params(member.organizationId(), invoiceId).update();
        if (withdrawn == 0) {
            throw new InvoiceCheckedException("The invoice is not checked");
        }
        recorded(invoiceId, userId, "invoice.check_withdrawn", true);
        events.publishEvent(new InvoiceChanged(member.organizationId(), documentId));
    }

    private UUID documentOf(UUID invoiceId) {
        // Named, though row-level security lets no other organization's row through: both layers (ADR 0020).
        return jdbc.sql("""
                        select i.document_id from invoices i
                        join document_standing d on d.tenant_id = i.tenant_id and d.id = i.document_id
                        where i.tenant_id = ? and i.id = ? and d.discarded_at is null""")
                .params(member.organizationId(), invoiceId)
                .query(UUID.class)
                .optional()
                .orElseThrow(InvoiceNotFoundException::new);
    }

    private void recorded(UUID invoiceId, UUID userId, String action, boolean before) {
        events.publishEvent(new AuditEvent(
                member.organizationId(),
                userId,
                member.role(),
                action,
                new AuditEvent.Target("invoice", invoiceId),
                Map.of("checked", before),
                Map.of("checked", !before)));
    }
}
