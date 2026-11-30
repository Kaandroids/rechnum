package de.rechnum.invoice;

import de.rechnum.audit.AuditEvent;
import de.rechnum.organization.CurrentMember;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * A person's changes to the values the analysis read (ADR 0045). Each is kept with its reason where it goes with the
 * document; the invoice is judged again by the analysis's rules with every correction applied, and the change gets one
 * audit entry, which holds no value (ADR 0042).
 */
@Component
class InvoiceChanges {

    private final JdbcClient jdbc;
    private final Invoices invoices;
    private final InvoiceJudge judge;
    private final CurrentMember member;
    private final ApplicationEventPublisher events;

    InvoiceChanges(
            JdbcClient jdbc,
            Invoices invoices,
            InvoiceJudge judge,
            CurrentMember member,
            ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.invoices = invoices;
        this.judge = judge;
        this.member = member;
        this.events = events;
    }

    /**
     * Changes the values of an invoice whose document is not in the trash. A value given as it already stands is no
     * change; with none, nothing is written.
     *
     * @param values each field's new text, by field; null or blank where the value is not on the document
     * @param reasonText the person's own words, for {@link ChangeReason#OTHER} only
     * @throws InvoiceNotFoundException if the organization has no such invoice outside the trash
     * @throws InvoiceJudge.UnknownFieldException if a field is not one a person may change
     * @throws InvoiceCheckedException if the invoice is checked
     */
    @Transactional
    void change(
            UUID invoiceId,
            Map<String, @Nullable String> values,
            @Nullable ChangeReason reason,
            @Nullable String reasonText,
            UUID userId) {
        var organizationId = member.organizationId();
        // Held while it is judged again: two changes at once each see the other's corrections, not a half of them.
        // The document is only read: a discard at the same moment may still let this change through, which keeps it
        // with the invoice, out of sight until the document is restored.
        var invoice = jdbc.sql("""
                        select i.document_id, i.values_salt, i.checked_at is not null as checked from invoices i
                        join document_standing d on d.tenant_id = i.tenant_id and d.id = i.document_id
                        where i.tenant_id = ? and i.id = ? and d.discarded_at is null
                        for update of i""")
                .params(organizationId, invoiceId)
                .query((row, number) -> new Held(
                        row.getObject("document_id", UUID.class),
                        row.getString("values_salt"),
                        row.getBoolean("checked")))
                .optional()
                .orElseThrow(InvoiceNotFoundException::new);
        // Held above, so a check made at the same moment is seen, or waits for this change (ADR 0046).
        if (invoice.checked()) {
            throw new InvoiceCheckedException("The invoice is checked");
        }
        // Every field asked for is checked, also one given as it stands: a wrong name is said, not passed over.
        var changeable = judge.changeable(organizationId, invoice.documentId());
        if (!changeable.containsAll(values.keySet())) {
            throw new UnknownFieldException();
        }
        var standing = new HashMap<String, @Nullable String>();
        var asData = new HashMap<String, @Nullable String>();
        jdbc.sql("select field, printed, value from invoice_fields where tenant_id = ? and invoice_id = ?")
                .params(organizationId, invoiceId)
                .query((row, number) -> {
                    asData.put(row.getString("field"), row.getString("value"));
                    return standing.put(row.getString("field"), row.getString("printed"));
                })
                .list();
        // What changes now, not what was given as it stands or saved before (#526).
        var changing = new HashMap<String, @Nullable String>();
        values.forEach((field, given) -> {
            var after = blank(given) ? null : given.strip();
            if (!Objects.equals(standing.get(field), after)) {
                changing.put(field, after);
            }
        });
        judge.requireRates(changing);
        var changed = new ArrayList<String>();
        values.forEach((field, given) -> {
            var after = blank(given) ? null : given.strip();
            var before = standing.get(field);
            // A choice, such as the payment method, is given as its value, not as the text it was read from (ADR 0050).
            if (Objects.equals(before, after)
                    || (judge.isChoice(field) && after != null && after.equals(asData.get(field)))) {
                return;
            }
            jdbc.sql("""
                            insert into invoice_value_changes
                                (tenant_id, invoice_id, field, before_text, after_text, reason, reason_text,
                                 changed_by)
                            values (?, ?, ?, ?, ?, ?, ?, ?)""")
                    .params(
                            organizationId,
                            invoiceId,
                            field,
                            before,
                            after,
                            reason == null ? null : reason.name(),
                            reasonText,
                            userId)
                    .update();
            changed.add(field);
        });
        if (changed.isEmpty()) {
            return;
        }
        var before = invoices.recorded(invoiceId);
        var judged = judge.judge(
                organizationId, invoice.documentId(), invoices.corrections(organizationId, invoice.documentId()));
        invoices.judgedAgain(invoiceId, invoice.salt(), judged);
        var after = new LinkedHashMap<>(invoices.recorded(invoiceId));
        after.put("changed", changed.stream().sorted().toList());
        after.put("reason", reason == null ? null : reason.name());
        // The person's own words may name people: proven by their hash, kept with the document (ADR 0045).
        after.put("reasonTextHash", reasonText == null ? null : Invoices.hash(invoice.salt(), reasonText));
        events.publishEvent(new AuditEvent(
                organizationId,
                userId,
                member.role(),
                "invoice.values_changed",
                new AuditEvent.Target("invoice", invoiceId),
                before,
                after));
        events.publishEvent(new InvoiceChanged(organizationId, invoice.documentId()));
    }

    /**
     * Empty, or only spaces: as the analysis takes a printed text, also no-break and narrow spaces, which
     * {@link String#isBlank()} keeps. Such a value is not on the document.
     */
    static boolean blank(@Nullable String given) {
        return given == null
                || given.codePoints().allMatch(point -> Character.isWhitespace(point) || Character.isSpaceChar(point));
    }

    private record Held(UUID documentId, String salt, boolean checked) {}
}
