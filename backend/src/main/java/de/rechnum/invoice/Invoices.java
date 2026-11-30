package de.rechnum.invoice;

import de.rechnum.audit.AuditEvent;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.SortedMap;
import java.util.TreeMap;
import java.util.UUID;
import java.util.stream.Collectors;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.databind.json.JsonMapper;

/** What other modules may do with the invoices of an organization. */
@Component
public class Invoices {

    private static final java.util.regex.Pattern POSITION_PART =
            java.util.regex.Pattern.compile("positions\\[(\\d+)]\\.(\\w+)");

    // Separators no printed text holds, so two different sets of values never give the same content to hash; a
    // missing text is not the empty one.
    private static final char RECORD = '\u001e';
    private static final char UNIT = '\u001f';
    private static final char NOTHING = '\u0000';

    private final JdbcClient jdbc;
    private final ApplicationEventPublisher events;
    private final PositionAccounts positionAccounts;
    private final JsonMapper json;

    Invoices(JdbcClient jdbc, ApplicationEventPublisher events, PositionAccounts positionAccounts, JsonMapper json) {
        this.jdbc = jdbc;
        this.events = events;
        this.positionAccounts = positionAccounts;
        this.json = json;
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
        return record(invoice, null, null);
    }

    /**
     * @param userId the person who entered the invoice by hand (ADR 0049), whom the audit entry names and says so of;
     *     null for a run of the analysis. The caller makes sure the document has no invoice yet.
     */
    UUID record(AnalysedInvoice invoice, @Nullable UUID userId, @Nullable String role) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("An invoice is recorded in the transaction that ends its run");
        }
        var existing = jdbc.sql("""
                        select id, values_salt, checked_at is not null as checked from invoices
                        where tenant_id = ? and document_id = ? for update""")
                .params(invoice.organizationId(), invoice.documentId())
                .query((row, number) -> new Existing(
                        row.getObject("id", UUID.class), row.getString("values_salt"), row.getBoolean("checked")))
                .optional()
                .orElse(null);
        // A checked invoice stays as it was checked (ADR 0046, GoBD). No run reaches one today; one that did fails
        // visibly instead of writing over what a person checked.
        if (existing != null && existing.checked()) {
            throw new IllegalStateException("A checked invoice is not analysed again");
        }
        var salt = existing == null ? UUID.randomUUID().toString() : existing.salt();
        var hash = hash(salt, invoice);
        var service = invoice.service();
        Map<String, Object> before = null;
        UUID id;
        if (existing == null) {
            id = jdbc.sql("""
                            insert into invoices
                                (tenant_id, document_id, status, average_confidence, average_threshold,
                                 minimum_threshold, service_date, service_from, service_to, service_rule,
                                 values_salt, values_hash, tax_case, tax_case_reasons, open_doubts, missing)
                            values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?::jsonb, ?) returning id""")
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
                            hash,
                            invoice.taxCase() == null ? null : invoice.taxCase().taxCase(),
                            invoice.taxCase() == null ? null : invoice.taxCase().reasons(),
                            openDoubts(invoice),
                            invoice.missing().toArray(String[]::new))
                    .query(UUID.class)
                    .single();
            writeValues(id, invoice);
        } else {
            id = existing.id();
            before = recorded(id);
            write(id, invoice, hash);
        }
        // After the rows: what changed is locked before the organization's audit chain, as everywhere (AuditLog).
        var after = new LinkedHashMap<String, Object>(recorded(id));
        if (userId != null) {
            after.put("enteredByHand", true);
        }
        events.publishEvent(new AuditEvent(
                invoice.organizationId(),
                userId,
                role,
                existing == null ? "invoice.created" : "invoice.analysed_again",
                new AuditEvent.Target("invoice", id),
                before,
                after));
        events.publishEvent(new InvoiceChanged(invoice.organizationId(), invoice.documentId()));
        return id;
    }

    /**
     * The invoice judged again with a person's corrections (ADR 0045), in the transaction of the change, whose audit
     * entry records it: no entry of its own.
     */
    void judgedAgain(UUID id, String salt, AnalysedInvoice invoice) {
        write(id, invoice, hash(salt, invoice));
    }

    /** An invoice's status, judgement and values replaced by these. */
    private void write(UUID id, AnalysedInvoice invoice, String hash) {
        var service = invoice.service();
        jdbc.sql("""
                            update invoices
                            set status = ?, average_confidence = ?, average_threshold = ?, minimum_threshold = ?,
                                service_date = ?, service_from = ?, service_to = ?, service_rule = ?,
                                values_hash = ?, tax_case = ?, tax_case_reasons = ?::jsonb,
                                open_doubts = ?::jsonb, missing = ?, updated_at = now()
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
                        invoice.taxCase() == null ? null : invoice.taxCase().taxCase(),
                        invoice.taxCase() == null ? null : invoice.taxCase().reasons(),
                        openDoubts(invoice),
                        invoice.missing().toArray(String[]::new),
                        id)
                .update();
        jdbc.sql("delete from invoice_fields where invoice_id = ?").param(id).update();
        writeValues(id, invoice);
        // Which accounts still belong to their positions, and the keys people chose, by the invoice as it now stands
        // (ADR 0053).
        positionAccounts.markCurrent(id);
        positionAccounts.judgeChoices(id);
    }

    // By field and doubt, as the invoice shows them: the values are its own.
    private String openDoubts(AnalysedInvoice invoice) {
        return json.writeValueAsString(invoice.openDoubts().stream()
                .map(ValueDoubt::withoutValue)
                .distinct()
                .toList());
    }

    private void writeValues(UUID id, AnalysedInvoice invoice) {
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
        // A computed value names its rule and what it comes from instead of a confidence (ADR 0050).
        for (var computed : invoice.computed()) {
            jdbc.sql("""
                            insert into invoice_fields
                                (tenant_id, invoice_id, field, value, doubts, computed_rule, computed_from)
                            values (?, ?, ?, ?, ?, ?, ?)""")
                    .params(
                            invoice.organizationId(),
                            id,
                            computed.field(),
                            computed.value(),
                            computed.doubts().toArray(String[]::new),
                            computed.rule(),
                            computed.from().toArray(String[]::new))
                    .update();
        }
    }

    /**
     * Each position of an invoice by its place, with its parts as data, from its values by field
     * ({@code positions[3].quantity}): the one reading of what its positions are, for the account assignment that takes
     * them and for the accounts that are kept for them. A removed position has no parts and is not among them.
     */
    public static SortedMap<Integer, Map<String, String>> positions(Map<String, String> values) {
        var positions = new TreeMap<Integer, Map<String, String>>();
        values.forEach((field, value) -> {
            var part = POSITION_PART.matcher(field);
            if (part.matches() && value != null) {
                positions
                        .computeIfAbsent(Integer.parseInt(part.group(1)), place -> new TreeMap<>())
                        .put(part.group(2), value);
            }
        });
        return positions;
    }

    /**
     * A person's corrections of a document's invoice (ADR 0045): each field's text as its latest change left it, null
     * where it is not on the document. Every judgement of the invoice applies them, a new run's too, so a person's
     * change wins. Empty for a document without an invoice or without changes. In the caller's transaction and in the
     * given organization.
     */
    public Map<String, @Nullable String> corrections(UUID organizationId, UUID documentId) {
        // Holds the invoice first, as a change does: a run that ends while a person saves a change either waits for
        // it and applies it, or is done before the change judges the invoice again.
        jdbc.sql("select id from invoices where tenant_id = ? and document_id = ? for update")
                .params(organizationId, documentId)
                .query(UUID.class)
                .optional();
        var corrections = new LinkedHashMap<String, @Nullable String>();
        jdbc.sql("""
                        select distinct on (c.field) c.field, c.after_text
                        from invoice_value_changes c
                        join invoices i on i.tenant_id = c.tenant_id and i.id = c.invoice_id
                        where i.tenant_id = ? and i.document_id = ?
                        order by c.field, c.changed_at desc, c.id desc""")
                .params(organizationId, documentId)
                .query((row, number) -> corrections.put(row.getString("field"), row.getString("after_text")))
                .list();
        return corrections;
    }

    /**
     * The doubts people confirmed when they continued the document's invoice despite them (ADR 0061), by every
     * continuation of it, each with the value it was confirmed for: the judgement counts a doubt it finds as none while
     * it is among these, for the same value. Empty for a document without an invoice, or whose invoice no one
     * continued. In the caller's transaction and in the given organization.
     */
    public Set<ValueDoubt> confirmed(UUID organizationId, UUID documentId) {
        // Named, though row-level security lets no other organization's row through: both layers (ADR 0020).
        return jdbc.sql("""
                        select d ->> 'field' as field, d ->> 'doubt' as doubt, d ->> 'value' as value
                        from invoices i
                        join invoice_continuations c on c.tenant_id = i.tenant_id and c.invoice_id = i.id,
                        jsonb_array_elements(c.doubts) d
                        where i.tenant_id = ? and i.document_id = ?""")
                .params(organizationId, documentId)
                .query((row, number) ->
                        new ValueDoubt(row.getString("field"), row.getString("doubt"), row.getString("value")))
                .set();
    }

    /**
     * A doubt about one value.
     *
     * @param field such as {@code amounts.gross}
     * @param doubt why it is doubtful, such as {@code LOW_CONFIDENCE} or a failed check of the amounts
     */
    public record FieldDoubt(String field, String doubt) {}

    /**
     * A doubt about one value as it stood: what a person confirms by continuing the invoice (ADR 0061), and which
     * counts as confirmed only while the value is still the one they saw.
     *
     * @param field such as {@code amounts.gross}, or a list as a whole, such as {@code amounts.advances}
     * @param doubt why it is doubtful
     * @param value the value as the assessment judged it, as data where it can be read so, else as printed, a computed
     *     one's too; null where there is none, as for a list as a whole
     */
    public record ValueDoubt(
            String field, String doubt, @Nullable String value) {

        public FieldDoubt withoutValue() {
            return new FieldDoubt(field, doubt);
        }
    }

    /**
     * A document's invoice as it stands, for the account assignment (ADR 0053): whether it is checked, how it is
     * judged, its tax case and each value as data, a computed one too. Empty for a document without an invoice. In the
     * caller's transaction and in the given organization.
     */
    public Optional<Standing> standing(UUID organizationId, UUID documentId) {
        var invoice = jdbc.sql("""
                        select id, status, checked_at is not null as checked, tax_case,
                            (select reason ->> 'reason' from jsonb_array_elements(tax_case_reasons) reason
                             where reason ->> 'reason' like 'SENDER\\_%' limit 1) as sender_place
                        from invoices
                        where tenant_id = ? and document_id = ?""")
                .params(organizationId, documentId)
                .query((row, number) -> new Standing(
                        row.getObject("id", UUID.class),
                        InvoiceStatus.valueOf(row.getString("status")),
                        row.getBoolean("checked"),
                        row.getString("tax_case"),
                        row.getString("sender_place"),
                        Map.of()))
                .optional();
        return invoice.map(found -> {
            var values = new TreeMap<String, String>();
            jdbc.sql("""
                            select field, value from invoice_fields
                            where tenant_id = ? and invoice_id = ? and value is not null""")
                    .params(organizationId, found.id())
                    .query((row, number) -> values.put(row.getString("field"), row.getString("value")))
                    .list();
            return new Standing(
                    found.id(), found.status(), found.checked(), found.taxCase(), found.senderPlace(), values);
        });
    }

    /**
     * @param taxCase as TaxCases names it; null without call B's values
     * @param senderPlace where the tax case found the sender, as its reason names it ({@code SENDER_IN_GERMANY},
     *     {@code SENDER_IN_THE_EU}, {@code SENDER_OUTSIDE_THE_EU}, {@code SENDER_UNKNOWN}); null without a tax case
     * @param values each value that can be read as data, by field, in the fields' order; a field missing is not on the
     *     document, or cannot be read as what it should be
     */
    public record Standing(
            UUID id,
            InvoiceStatus status,
            boolean checked,
            @Nullable String taxCase,
            @Nullable String senderPlace,
            Map<String, String> values) {

        public Standing {
            values = Collections.unmodifiableMap(new TreeMap<>(values));
        }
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
     * The earliest other invoice of the organization that is the same invoice as the one described (#343, ADR 0047):
     * the same sender, number and invoice date. Invoices whose documents are in the trash do not count, nor the given
     * document's own. A value a person corrected counts as corrected. In the caller's transaction and in the given
     * organization.
     */
    public Optional<UUID> repeated(UUID organizationId, UUID documentId, SameInvoice invoice) {
        // Held to the transaction's end (ADR 0050): two transactions that would record the same invoice, such as two
        // runs ending at once, ask one after the other, and the later sees the earlier's invoice once it is committed.
        // By number and date, which every way of telling the sender shares.
        jdbc.sql(
                        "select pg_advisory_xact_lock(hashtextextended(cast(:organization as text) || '|' || %s || '|' || :date, 0))"
                                .formatted(COMPARED.formatted("cast(:number as text)")))
                .param("organization", organizationId)
                .param("number", invoice.number())
                .param("date", invoice.invoiceDate())
                .query((row, number) -> true)
                .single();
        // The sender by the surest field both invoices have: a VAT id names one business, a name may not. Two VAT ids
        // that differ are two senders, whatever their names say.
        var sender = new StringBuilder("case");
        for (var field : SameInvoice.SENDER_FIELDS) {
            var has = "exists (select 1 from invoice_fields f where f.tenant_id = i.tenant_id and f.invoice_id = i.id"
                    + " and f.field = 'sender.%s' and f.value is not null)".formatted(field);
            sender.append(" when cast(:%1$s as text) is not null and %2$s then exists (select 1 from invoice_fields f"
                            .formatted(field, has))
                    .append(" where f.tenant_id = i.tenant_id and f.invoice_id = i.id and f.field = 'sender.%s'"
                            .formatted(field))
                    .append(" and %s = %s)".formatted(COMPARED.formatted("f.value"), COMPARED.formatted(":" + field)));
        }
        sender.append(" else false end");
        return jdbc.sql("""
                        select i.id from invoices i
                        join document_standing d
                            on d.tenant_id = i.tenant_id and d.id = i.document_id and d.discarded_at is null
                        where i.tenant_id = :organization and i.document_id <> :document
                          and exists (select 1 from invoice_fields f
                                      where f.tenant_id = i.tenant_id and f.invoice_id = i.id
                                        and f.field = 'identity.invoiceNumber' and %1$s = %2$s)
                          and exists (select 1 from invoice_fields f
                                      where f.tenant_id = i.tenant_id and f.invoice_id = i.id
                                        and f.field = 'identity.invoiceDate' and f.value = :date)
                          and %3$s
                        order by d.uploaded_at, d.id
                        limit 1""".formatted(COMPARED.formatted("f.value"), COMPARED.formatted(":number"), sender))
                .param("organization", organizationId)
                .param("document", documentId)
                .param("number", invoice.number())
                .param("date", invoice.invoiceDate())
                .param("vatId", invoice.vatId())
                .param("taxNumber", invoice.taxNumber())
                .param("name", invoice.name())
                .query(UUID.class)
                .optional();
    }

    // "RE 2026-4711" and "re2026-4711" are the same number, as "Kaiser GmbH" and "KAISER GmbH" the same name.
    private static final String COMPARED = "upper(regexp_replace(%s, '\\s', '', 'g'))";

    /**
     * What an invoice is told by from others (#343, ADR 0047): its sender, known by any of its VAT id, tax number and
     * name, its number and its invoice date.
     *
     * @param invoiceDate the invoice date in ISO notation
     */
    public record SameInvoice(
            @Nullable String vatId,
            @Nullable String taxNumber,
            @Nullable String name,
            String number,
            String invoiceDate) {

        /** The sender's fields, the surest first, as {@code sender.<field>} names them. */
        public static final List<String> SENDER_FIELDS = List.of("vatId", "taxNumber", "name");

        /** What an invoice is told by, from its values as data; none without a sender, number or date. */
        public static java.util.Optional<SameInvoice> of(AnalysedInvoice invoice) {
            var values = new java.util.HashMap<String, String>();
            for (var value : invoice.values()) {
                if (value.value() != null) {
                    values.put(value.field(), value.value());
                }
            }
            var number = values.get("identity.invoiceNumber");
            var date = values.get("identity.invoiceDate");
            var vatId = values.get("sender.vatId");
            var taxNumber = values.get("sender.taxNumber");
            var name = values.get("sender.name");
            return number == null || date == null || (vatId == null && taxNumber == null && name == null)
                    ? java.util.Optional.empty()
                    : java.util.Optional.of(new SameInvoice(vatId, taxNumber, name, number, date));
        }

        public SameInvoice {
            if (vatId == null && taxNumber == null && name == null) {
                throw new IllegalArgumentException("An invoice without a sender cannot be compared");
            }
        }
    }

    /**
     * These invoices as their documents name them, also those whose documents are in the trash, which says so. In the
     * caller's transaction and in the given organization.
     */
    public Map<UUID, Named> named(UUID organizationId, Collection<UUID> invoiceIds) {
        if (invoiceIds.isEmpty()) {
            return Map.of();
        }
        return jdbc
                .sql("""
                        select i.id, i.document_id, d.file_name, d.discarded_at is not null as in_trash,
                               max(f.printed) filter (where f.field = 'identity.invoiceNumber') as number,
                               max(f.printed) filter (where f.field = 'sender.name') as sender
                        from invoices i
                        join document_standing d on d.tenant_id = i.tenant_id and d.id = i.document_id
                        left join invoice_fields f on f.tenant_id = i.tenant_id and f.invoice_id = i.id
                            and f.field in ('identity.invoiceNumber', 'sender.name')
                        where i.tenant_id = :organization and i.id in (:invoices)
                        group by i.id, i.document_id, d.file_name, d.discarded_at""")
                .param("organization", organizationId)
                .param("invoices", invoiceIds)
                .query((row, number) -> new Named(
                        row.getObject("id", UUID.class),
                        row.getObject("document_id", UUID.class),
                        row.getString("file_name"),
                        row.getString("number"),
                        row.getString("sender"),
                        row.getBoolean("in_trash")))
                .list()
                .stream()
                .collect(Collectors.toMap(Named::id, named -> named));
    }

    /**
     * An invoice as its document names it.
     *
     * @param number the invoice's number as printed
     * @param sender the sender's name as printed
     * @param documentId the document it was read from, to compare another with
     * @param fileName its document's file name
     * @param inTrash whether its document is in the trash
     */
    public record Named(
            UUID id,
            UUID documentId,
            String fileName,
            @Nullable String number,
            @Nullable String sender,
            boolean inTrash) {}

    /**
     * An invoice as the document it was read from names it.
     *
     * @param number the invoice's number as printed
     * @param sender the sender's name as printed
     */
    public record OfDocument(
            UUID id, @Nullable String number, @Nullable String sender) {}

    /**
     * The invoice as an audit entry keeps it: its document, its status, what it was judged by, for each value the
     * model's confidence and why it is doubtful, and the fields of the values the law requires that are missing.
     *
     * <p>Never the values themselves (GDPR Art. 17, ADR 0042): names, addresses and tax ids are personal data, the
     * audit log cannot be changed, and a document deleted for good takes its content with it. The entry keeps the hash
     * of the values instead, which proves afterwards what the analysis had read without saying it.
     */
    Map<String, Object> recorded(UUID id) {
        var invoice = new LinkedHashMap<String, Object>();
        jdbc.sql("""
                        select document_id, status, average_confidence, average_threshold, minimum_threshold,
                               values_hash, missing
                        from invoices where id = ?""")
                .param(id)
                .query((row, number) -> {
                    invoice.put("document", row.getObject("document_id", UUID.class));
                    invoice.put("status", row.getString("status"));
                    invoice.put("averageConfidence", row.getInt("average_confidence"));
                    invoice.put("averageThreshold", row.getInt("average_threshold"));
                    invoice.put("minimumThreshold", row.getInt("minimum_threshold"));
                    invoice.put("valuesHash", row.getString("values_hash"));
                    // Which fields, never what: a missing value has none (ADR 0062).
                    invoice.put("missing", List.of((String[])
                            row.getArray("missing").getArray()));
                    return invoice;
                })
                .single();
        var values = new LinkedHashMap<String, Object>();
        jdbc.sql("""
                        select field, confidence, computed_rule, doubts from invoice_fields
                        where invoice_id = ? order by field""")
                .param(id)
                .query((row, number) -> {
                    var value = new LinkedHashMap<String, Object>();
                    var confidence = row.getObject("confidence", Integer.class);
                    if (confidence != null) {
                        value.put("confidence", confidence);
                    } else {
                        value.put("computed", row.getString("computed_rule"));
                    }
                    value.put(
                            "doubts", List.of((String[]) row.getArray("doubts").getArray()));
                    return values.put(row.getString("field"), value);
                })
                .list();
        invoice.put("values", values);
        return invoice;
    }

    /**
     * The values' hash, with what a rule computed and the tax case, which drive the booking as the values do (ADR
     * 0050): proven alike, without saying them.
     */
    static String hash(String salt, AnalysedInvoice invoice) {
        var content = new StringBuilder(hash(salt, invoice.values()));
        invoice.computed().stream()
                .sorted(Comparator.comparing(AnalysedInvoice.Computed::field))
                .forEach(computed -> content.append(RECORD)
                        .append(computed.field())
                        .append(UNIT)
                        .append(computed.value())
                        .append(UNIT)
                        .append(computed.rule())
                        .append(UNIT)
                        .append(String.join(",", computed.from())));
        if (invoice.taxCase() != null) {
            content.append(RECORD)
                    .append("taxCase")
                    .append(UNIT)
                    .append(invoice.taxCase().taxCase())
                    .append(UNIT)
                    .append(invoice.taxCase().reasons());
        }
        // Over the values' own hash: an invoice with neither keeps the hash it had.
        return invoice.computed().isEmpty() && invoice.taxCase() == null
                ? content.toString()
                : sha256(content.toString());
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
        return sha256(content.toString());
    }

    /**
     * The SHA-256 of a person's own words, such as the reason for a change, after the invoice's salt (ADR 0045): the
     * audit entry proves what was written without saying it, and the salt goes with the invoice.
     */
    static String hash(String salt, String text) {
        return sha256(salt + RECORD + text);
    }

    private static String sha256(String content) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256").digest(content.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("Every Java platform has SHA-256", e);
        }
    }

    private record Existing(UUID id, String salt, boolean checked) {}
}
