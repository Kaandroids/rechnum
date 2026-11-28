package de.rechnum.invoice;

import de.rechnum.organization.AuditSubjects;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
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
    public Map<UUID, Subject> ofInvoices(UUID organizationId, Set<UUID> invoiceIds) {
        return invoices.named(organizationId, invoiceIds).values().stream()
                .collect(Collectors.toMap(
                        Invoices.Named::id,
                        named -> new Subject(
                                named.id(), named.documentId(), named.sender(), named.number(), named.fileName())));
    }

    @Override
    @Transactional(readOnly = true)
    public Map<UUID, Subject> ofDocuments(UUID organizationId, Set<UUID> documentIds) {
        if (documentIds.isEmpty()) {
            return Map.of();
        }
        return jdbc
                .sql("""
                        select d.id, d.file_name, i.id as invoice_id,
                               max(f.printed) filter (where f.field = 'identity.invoiceNumber') as number,
                               max(f.printed) filter (where f.field = 'sender.name') as sender
                        from document_standing d
                        left join invoices i on i.tenant_id = d.tenant_id and i.document_id = d.id
                        left join invoice_fields f on f.tenant_id = i.tenant_id and f.invoice_id = i.id
                            and f.field in ('identity.invoiceNumber', 'sender.name')
                        where d.tenant_id = :organization and d.id in (:documents)
                        group by d.id, d.file_name, i.id""")
                .param("organization", organizationId)
                .param("documents", documentIds)
                .query((row, number) -> new Subject(
                        row.getObject("invoice_id", UUID.class),
                        row.getObject("id", UUID.class),
                        row.getString("sender"),
                        row.getString("number"),
                        row.getString("file_name")))
                .list()
                .stream()
                .collect(Collectors.toMap(Subject::documentId, subject -> subject));
    }
}
