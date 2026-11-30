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
    private final PositionAccounts positionAccounts;
    private final AccountAssignment assignment;

    InvoiceChecks(
            JdbcClient jdbc,
            Documents documents,
            CurrentMember member,
            ApplicationEventPublisher events,
            PositionAccounts positionAccounts,
            AccountAssignment assignment) {
        this.jdbc = jdbc;
        this.documents = documents;
        this.member = member;
        this.events = events;
        this.positionAccounts = positionAccounts;
        this.assignment = assignment;
    }

    /**
     * @throws InvoiceNotFoundException if the organization has no such invoice outside the trash
     * @throws InvoiceCheckedException if it is checked already
     * @throws OpenDoubtsException if a doubt that stops it is open, neither corrected nor continued past
     * @throws AccountsNeedActionException if a position's account needs a person first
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
        // Then the invoice, as an assignment's end holds it: its accounts stay as judged here until the check is made.
        var organizationId = member.organizationId();
        positionAccounts.hold(organizationId, documentId);
        var unchecked = jdbc.sql("""
                        select status, jsonb_array_length(open_doubts) > 0 as stopped from invoices
                        where tenant_id = ? and id = ? and checked_at is null""")
                .params(organizationId, invoiceId)
                .query((row, number) -> new Unchecked(row.getString("status"), row.getBoolean("stopped")))
                .optional()
                .orElseThrow(() -> new InvoiceCheckedException("The invoice is checked already"));
        var status = unchecked.status();
        // Nothing may stop a checked invoice (ADR 0062): a stopping doubt is corrected or continued past first (ADR
        // 0061), whether or not its accounts were chosen before it arose (#531).
        if (unchecked.stopped()) {
            throw new OpenDoubtsException();
        }
        var values = positionAccounts.values(invoiceId);
        // A checked invoice keeps its accounts (ADR 0046): each is to be right first (ADR 0053).
        if (PositionAccounts.needAction(
                positionAccounts.of(invoiceId, values),
                Invoices.positions(values).keySet(),
                assignment.of(organizationId, documentId, InvoiceStatus.valueOf(status), false))) {
            throw new AccountsNeedActionException();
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

    /** An invoice not checked yet: how it is judged, and whether a doubt that stops it is open. */
    private record Unchecked(String status, boolean stopped) {}
}
