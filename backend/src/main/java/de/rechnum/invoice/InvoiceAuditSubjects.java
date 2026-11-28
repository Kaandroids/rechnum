package de.rechnum.invoice;

import de.rechnum.organization.AuditSubjects;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Names invoices and documents for the audit log (ADR 0059). Here, not in the document module, since a document's entry
 * names the invoice read from it, and only this module may read both. Documents are read through the view the document
 * module publishes (ADR 0044); one in the trash still exists and is named.
 */
@Component
class InvoiceAuditSubjects implements AuditSubjects {

    private final Invoices invoices;
    private final JdbcClient jdbc;

    InvoiceAuditSubjects(Invoices invoices, JdbcClient jdbc) {
        this.invoices = invoices;
        this.jdbc = jdbc;
    }

    @Override
    @Transactional(readOnly = true)
    public Map<UUID, Subject> name(UUID organizationId, String targetType, Set<UUID> ids) {
        return switch (targetType) {
            case "invoice" -> ofInvoices(organizationId, ids);
            case "document" -> ofDocuments(organizationId, ids);
            default -> Map.of();
        };
    }

    private Map<UUID, Subject> ofInvoices(UUID organizationId, Set<UUID> invoiceIds) {
        var named = invoices.named(organizationId, invoiceIds);
        var subjects = new HashMap<UUID, Subject>();
        named.forEach((id, invoice) -> subjects.put(
                id, new Subject(id, invoice.documentId(), invoice.sender(), invoice.number(), invoice.fileName())));
        return subjects;
    }

    /** A document by its file name, and the invoice read from it named as an invoice entry names it. */
    private Map<UUID, Subject> ofDocuments(UUID organizationId, Set<UUID> documentIds) {
        if (documentIds.isEmpty()) {
            return Map.of();
        }
        record Found(UUID id, String fileName, @Nullable UUID invoiceId) {}
        var found = jdbc.sql("""
                        select d.id, d.file_name, i.id as invoice_id
                        from document_standing d
                        left join invoices i on i.tenant_id = d.tenant_id and i.document_id = d.id
                        where d.tenant_id = :organization and d.id in (:documents)""")
                .param("organization", organizationId)
                .param("documents", documentIds)
                .query((row, number) -> new Found(
                        row.getObject("id", UUID.class),
                        row.getString("file_name"),
                        row.getObject("invoice_id", UUID.class)))
                .list();
        var named = invoices.named(
                organizationId,
                found.stream().map(Found::invoiceId).filter(Objects::nonNull).toList());
        var subjects = new HashMap<UUID, Subject>();
        found.forEach(document -> {
            var invoice = document.invoiceId() == null ? null : named.get(document.invoiceId());
            subjects.put(
                    document.id(),
                    new Subject(
                            document.invoiceId(),
                            document.id(),
                            invoice == null ? null : invoice.sender(),
                            invoice == null ? null : invoice.number(),
                            document.fileName()));
        });
        return subjects;
    }
}
