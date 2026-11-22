package de.rechnum.invoice;

import de.rechnum.audit.AuditEvent;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Collection;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** What other modules may do with the invoices of an organization. */
@Component
public class Invoices {

    // Separators no printed text holds, so two different sets of values never give the same content to hash; a
    // missing text is not the empty one.
    private static final char RECORD = '\u001e';
    private static final char UNIT = '\u001f';
    private static final char NOTHING = '\u0000';

    private final JdbcClient jdbc;
    private final ApplicationEventPublisher events;

    Invoices(JdbcClient jdbc, ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.events = events;
    }

    /**
     * Records what a run of the analysis made of a document: its invoice is created, or, if an earlier run created it,
     * takes the values of this run. A document never has a second invoice (ADR 0039). Each is written with its audit
     * entry (ADR 0016), which names no person, since the analysis acted, and holds no value, only their hash.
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
        var existing = jdbc.sql(
                        "select id, values_salt from invoices where tenant_id = ? and document_id = ? for update")
                .params(invoice.organizationId(), invoice.documentId())
                .query((row, number) -> new Existing(row.getObject("id", UUID.class), row.getString("values_salt")))
                .optional()
                .orElse(null);
        var salt = existing == null ? UUID.randomUUID().toString() : existing.salt();
        var hash = hash(salt, invoice.values());
        var service = invoice.service();
        Map<String, Object> before = null;
        UUID id;
        if (existing == null) {
            id = jdbc.sql("""
                            insert into invoices
                                (tenant_id, document_id, status, average_confidence, average_threshold,
                                 minimum_threshold, service_date, service_from, service_to, service_rule,
                                 values_salt, values_hash)
                            values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) returning id""")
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
                            service == null ? null : service.rule(),
                            salt,
                            hash)
                    .query(UUID.class)
                    .single();
        } else {
            id = existing.id();
            before = recorded(id);
            jdbc.sql("""
                            update invoices
                            set status = ?, average_confidence = ?, average_threshold = ?, minimum_threshold = ?,
                                service_date = ?, service_from = ?, service_to = ?, service_rule = ?,
                                values_hash = ?, updated_at = now()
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
                            hash,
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
     * The invoices of these documents, as a line under each document names them. A document without an invoice, in the
     * trash, or of another organization, is not among them. In the caller's transaction and in the given organization.
     */
    public Map<UUID, OfDocument> ofDocuments(UUID organizationId, Collection<UUID> documentIds) {
        if (documentIds.isEmpty()) {
            return Map.of();
        }
        return jdbc
                .sql("""
                        select i.document_id, i.id,
                               max(f.printed) filter (where f.field = 'identity.invoiceNumber') as number,
                               max(f.printed) filter (where f.field = 'sender.name') as sender
                        from invoices i
                        join document_standing d
                            on d.tenant_id = i.tenant_id and d.id = i.document_id and d.discarded_at is null
                        left join invoice_fields f on f.tenant_id = i.tenant_id and f.invoice_id = i.id
                            and f.field in ('identity.invoiceNumber', 'sender.name')
                        where i.tenant_id = :organization and i.document_id in (:documents)
                        group by i.document_id, i.id""")
                .param("organization", organizationId)
                .param("documents", documentIds)
                .query((row, number) -> Map.entry(
                        row.getObject("document_id", UUID.class),
                        new OfDocument(
                                row.getObject("id", UUID.class), row.getString("number"), row.getString("sender"))))
                .list()
                .stream()
                .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
    }

    /**
     * An invoice as the document it was read from names it.
     *
     * @param number the invoice's number as printed
     * @param sender the sender's name as printed
     */
    public record OfDocument(
            UUID id, @Nullable String number, @Nullable String sender) {}

    /**
     * The invoice as an audit entry keeps it: its document, its status, what it was judged by, and for each value the
     * model's confidence and why it is doubtful.
     *
     * <p>Never the values themselves (GDPR Art. 17, ADR 0042): names, addresses and tax ids are personal data, the
     * audit log cannot be changed, and a document deleted for good takes its content with it. The entry keeps the hash
     * of the values instead, which proves afterwards what the analysis had read without saying it.
     */
    private Map<String, Object> recorded(UUID id) {
        var invoice = new LinkedHashMap<String, Object>();
        jdbc.sql("""
                        select document_id, status, average_confidence, average_threshold, minimum_threshold,
                               values_hash
                        from invoices where id = ?""")
                .param(id)
                .query((row, number) -> {
                    invoice.put("document", row.getObject("document_id", UUID.class));
                    invoice.put("status", row.getString("status"));
                    invoice.put("averageConfidence", row.getInt("average_confidence"));
                    invoice.put("averageThreshold", row.getInt("average_threshold"));
                    invoice.put("minimumThreshold", row.getInt("minimum_threshold"));
                    invoice.put("valuesHash", row.getString("values_hash"));
                    return invoice;
                })
                .single();
        var values = new LinkedHashMap<String, Object>();
        jdbc.sql("select field, confidence, doubts from invoice_fields where invoice_id = ? order by field")
                .param(id)
                .query((row, number) -> {
                    var value = new LinkedHashMap<String, Object>();
                    value.put("confidence", row.getInt("confidence"));
                    value.put(
                            "doubts", List.of((String[]) row.getArray("doubts").getArray()));
                    return values.put(row.getString("field"), value);
                })
                .list();
        invoice.put("values", values);
        return invoice;
    }

    /**
     * The SHA-256 of the values, in the order of their field names, each as its field, its printed text and its value
     * as data, after the invoice's salt. Without the salt a value of few possible contents, such as a date, could be
     * found by trying them all; the salt is deleted with the invoice.
     */
    static String hash(String salt, List<AnalysedInvoice.Value> values) {
        var content = new StringBuilder(salt);
        values.stream()
                .sorted(Comparator.comparing(AnalysedInvoice.Value::field))
                .forEach(value -> content.append(RECORD)
                        .append(value.field())
                        .append(UNIT)
                        .append(value.printed() == null ? NOTHING : value.printed())
                        .append(UNIT)
                        .append(value.value() == null ? NOTHING : value.value()));
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256")
                            .digest(content.toString().getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("Every Java platform has SHA-256", e);
        }
    }

    private record Existing(UUID id, String salt) {}
}
