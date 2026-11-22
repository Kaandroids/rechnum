package de.rechnum.invoice;

import de.rechnum.audit.AuditEvent;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** What other modules may do with the invoices of an organization. */
@Component
public class Invoices {

    private final JdbcClient jdbc;
    private final ApplicationEventPublisher events;

    Invoices(JdbcClient jdbc, ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.events = events;
    }

    /**
     * Records what a run of the analysis made of a document: its invoice is created, or, if an earlier run created it,
     * takes the values of this run. A document never has a second invoice (ADR 0039). Each is written with its audit
     * entry (ADR 0016), which names no person: the analysis acted.
     *
     * <p>In the caller's transaction and in the organization row-level security is set to there, as the analysis works
     * outside requests; either the run's end and its invoice are committed, or neither.
     *
     * @return the invoice's id
     */
    public UUID record(AnalysedInvoice invoice) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("An invoice is recorded in the transaction that ends its run");
        }
        var existing = jdbc.sql("select id from invoices where tenant_id = ? and document_id = ? for update")
                .params(invoice.organizationId(), invoice.documentId())
                .query(UUID.class)
                .optional()
                .orElse(null);
        var service = invoice.service();
        Map<String, Object> before = null;
        UUID id;
        if (existing == null) {
            id = jdbc.sql("""
                            insert into invoices
                                (tenant_id, document_id, status, average_confidence, average_threshold,
                                 minimum_threshold, service_date, service_from, service_to, service_rule)
                            values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) returning id""")
                    .params(
                            invoice.organizationId(),
                            invoice.documentId(),
                            invoice.status().name(),
                            invoice.averageConfidence(),
                            invoice.averageThreshold(),
                            invoice.minimumThreshold(),
                            service == null ? null : service.date(),
                            service == null ? null : service.from(),
                            service == null ? null : service.to(),
                            service == null ? null : service.rule())
                    .query(UUID.class)
                    .single();
        } else {
            id = existing;
            before = recorded(id);
            jdbc.sql("""
                            update invoices
                            set status = ?, average_confidence = ?, average_threshold = ?, minimum_threshold = ?,
                                service_date = ?, service_from = ?, service_to = ?, service_rule = ?,
                                updated_at = now()
                            where id = ?""")
                    .params(
                            invoice.status().name(),
                            invoice.averageConfidence(),
                            invoice.averageThreshold(),
                            invoice.minimumThreshold(),
                            service == null ? null : service.date(),
                            service == null ? null : service.from(),
                            service == null ? null : service.to(),
                            service == null ? null : service.rule(),
                            id)
                    .update();
            jdbc.sql("delete from invoice_fields where invoice_id = ?")
                    .param(id)
                    .update();
        }
        for (var value : invoice.values()) {
            var place = value.place();
            jdbc.sql("""
                            insert into invoice_fields
                                (tenant_id, invoice_id, field, printed, value, confidence, doubts, page, x, y, width,
                                 height)
                            values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""")
                    .params(
                            invoice.organizationId(),
                            id,
                            value.field(),
                            value.printed(),
                            value.value(),
                            value.confidence(),
                            value.doubts().toArray(String[]::new),
                            place == null ? null : place.page(),
                            place == null ? null : place.x(),
                            place == null ? null : place.y(),
                            place == null ? null : place.width(),
                            place == null ? null : place.height())
                    .update();
        }
        // After the rows: what changed is locked before the organization's audit chain, as everywhere (AuditLog).
        events.publishEvent(new AuditEvent(
                invoice.organizationId(),
                null,
                null,
                existing == null ? "invoice.created" : "invoice.analysed_again",
                new AuditEvent.Target("invoice", id),
                before,
                recorded(id)));
        return id;
    }

    /**
     * The invoice as an audit entry keeps it: its document, its status and each value with the model's confidence, so a
     * later change by a person can be held against what the analysis read.
     */
    private Map<String, Object> recorded(UUID id) {
        var invoice = new LinkedHashMap<String, Object>();
        jdbc.sql("select document_id, status from invoices where id = ?")
                .param(id)
                .query((row, number) -> {
                    invoice.put("document", row.getObject("document_id", UUID.class));
                    invoice.put("status", row.getString("status"));
                    return invoice;
                })
                .single();
        var values = new LinkedHashMap<String, Object>();
        jdbc.sql("select field, printed, value, confidence from invoice_fields where invoice_id = ? order by field")
                .param(id)
                .query((row, number) -> {
                    var value = new LinkedHashMap<String, @Nullable Object>();
                    // The value as data, or as printed where it could not be read as data.
                    value.put(
                            "value",
                            row.getString("value") != null ? row.getString("value") : row.getString("printed"));
                    value.put("confidence", row.getInt("confidence"));
                    return values.put(row.getString("field"), value);
                })
                .list();
        invoice.put("values", values);
        return invoice;
    }
}
