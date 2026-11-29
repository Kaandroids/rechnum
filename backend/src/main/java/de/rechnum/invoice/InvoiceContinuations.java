package de.rechnum.invoice;

import de.rechnum.audit.AuditEvent;
import de.rechnum.organization.CurrentMember;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

/**
 * A person continues an invoice despite doubts no correction clears (ADR 0061): they confirm that the values stand so
 * on the document. The invoice keeps who, when, their note and the doubts as they stood; judged again, it counts as
 * having none while each doubt it has is among those, and its account assignment starts as after a correction (ADR
 * 0056).
 */
@Component
class InvoiceContinuations {

    private final JdbcClient jdbc;
    private final Invoices invoices;
    private final InvoiceJudge judge;
    private final CurrentMember member;
    private final ApplicationEventPublisher events;
    private final JsonMapper json;

    InvoiceContinuations(
            JdbcClient jdbc,
            Invoices invoices,
            InvoiceJudge judge,
            CurrentMember member,
            ApplicationEventPublisher events,
            JsonMapper json) {
        this.jdbc = jdbc;
        this.invoices = invoices;
        this.judge = judge;
        this.member = member;
        this.events = events;
        this.json = json;
    }

    /**
     * Confirms every doubt the invoice's values have now. Not taken back: a correction or a new analysis judges the
     * invoice again, and a doubt not confirmed then needs action again, to be cleared or confirmed in turn.
     *
     * @param note the person's own words; null for none
     * @throws InvoiceNotFoundException if the organization has no such invoice outside the trash
     * @throws InvoiceCheckedException if the invoice is checked
     * @throws NoReadingDoubtException if its reading needs no action, or no value of it has a doubt
     */
    @Transactional
    void proceed(UUID invoiceId, @Nullable String note, UUID userId) {
        var organizationId = member.organizationId();
        // Held while it is judged again, as a change holds it (InvoiceChanges): a change or a check at the same moment
        // waits for this one, or is seen by it.
        var invoice = jdbc.sql("""
                        select i.document_id, i.values_salt, i.status, i.checked_at is not null as checked
                        from invoices i
                        join document_standing d on d.tenant_id = i.tenant_id and d.id = i.document_id
                        where i.tenant_id = ? and i.id = ? and d.discarded_at is null
                        for update of i""")
                .params(organizationId, invoiceId)
                .query((row, number) -> new Held(
                        row.getObject("document_id", UUID.class),
                        row.getString("values_salt"),
                        InvoiceStatus.valueOf(row.getString("status")),
                        row.getBoolean("checked")))
                .optional()
                .orElseThrow(InvoiceNotFoundException::new);
        if (invoice.checked()) {
            throw new InvoiceCheckedException("The invoice is checked");
        }
        // The stored status is the reading's: an account's doubt is the accounts' to clear, not this.
        var doubts = invoices.doubts(invoiceId);
        if (invoice.status() != InvoiceStatus.ACTION_NEEDED || doubts.isEmpty()) {
            throw new NoReadingDoubtException();
        }
        jdbc.sql("""
                        update invoices
                        set continued_at = now(), continued_by = ?, continued_note = ?,
                            continued_doubts = ?::jsonb, updated_at = now()
                        where tenant_id = ? and id = ?""")
                .params(userId, note, json.writeValueAsString(doubts), organizationId, invoiceId)
                .update();
        var before = invoices.recorded(invoiceId);
        var judged = judge.judge(
                organizationId, invoice.documentId(), invoices.corrections(organizationId, invoice.documentId()));
        invoices.judgedAgain(invoiceId, invoice.salt(), judged);
        var after = new LinkedHashMap<>(invoices.recorded(invoiceId));
        after.put("confirmed", confirmed(doubts));
        // The person's own words may name people: proven by their hash, kept with the document (ADR 0042, 0061).
        after.put("noteHash", note == null ? null : Invoices.hash(invoice.salt(), note));
        events.publishEvent(new AuditEvent(
                organizationId,
                userId,
                member.role(),
                "invoice.continued",
                new AuditEvent.Target("invoice", invoiceId),
                before,
                after));
        events.publishEvent(new InvoiceChanged(organizationId, invoice.documentId()));
    }

    private static List<Map<String, String>> confirmed(List<Invoices.FieldDoubt> doubts) {
        return doubts.stream()
                .map(doubt -> Map.of("field", doubt.field(), "doubt", doubt.doubt()))
                .toList();
    }

    private record Held(UUID documentId, String salt, InvoiceStatus status, boolean checked) {}
}
