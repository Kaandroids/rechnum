package de.rechnum.invoice;

import de.rechnum.audit.AuditEvent;
import de.rechnum.organization.CurrentMember;
import java.util.LinkedHashMap;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

/**
 * A person continues an invoice despite doubts no correction clears (ADR 0061): they confirm that the values stand so
 * on the document. Each continuation is kept beside the earlier ones, with who, when, their note and the doubts it
 * confirmed, each with its value as it stood; judged again, the invoice counts as having none while each doubt it has
 * is among those of any continuation, for the same value, and its account assignment starts as after a correction (ADR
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
     * Confirms every doubt that makes the invoice's reading need action now and that no one confirmed yet, as the
     * judgement finds them: also those of no single value kept, such as a check of the advances as a whole. Not taken
     * back: a correction or a new analysis judges the invoice again, and a doubt not confirmed then, or one whose value
     * changed, needs action again, to be cleared or confirmed in turn.
     *
     * @param note the person's own words; null for none
     * @throws InvoiceNotFoundException if the organization has no such invoice outside the trash
     * @throws InvoiceCheckedException if the invoice is checked
     * @throws NoReadingDoubtException if no doubt of its reading is open
     */
    @Transactional
    void proceed(UUID invoiceId, @Nullable String note, UUID userId) {
        var organizationId = member.organizationId();
        // Held while it is judged again, as a change holds it (InvoiceChanges): a change, a check or a run's end at the
        // same moment waits for this one, or is seen by it.
        var invoice = jdbc.sql("""
                        select i.document_id, i.values_salt, i.checked_at is not null as checked
                        from invoices i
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
        if (invoice.checked()) {
            throw new InvoiceCheckedException("The invoice is checked");
        }
        // Judged as a correction judges it, so whatever holds its reading can be confirmed: a doubt of a computed
        // value,
        // or of a list as a whole, as much as one of a value kept. An account's doubt is the accounts' to clear.
        var corrections = invoices.corrections(organizationId, invoice.documentId());
        var open =
                judge.judge(organizationId, invoice.documentId(), corrections).openDoubts();
        if (open.isEmpty()) {
            throw new NoReadingDoubtException();
        }
        jdbc.sql("""
                        insert into invoice_continuations (tenant_id, invoice_id, continued_by, note, doubts)
                        values (?, ?, ?, ?, ?::jsonb)""")
                .params(organizationId, invoiceId, userId, note, json.writeValueAsString(open))
                .update();
        var before = invoices.recorded(invoiceId);
        invoices.judgedAgain(invoiceId, invoice.salt(), judge.judge(organizationId, invoice.documentId(), corrections));
        var after = new LinkedHashMap<>(invoices.recorded(invoiceId));
        // By field and doubt: the values confirmed are those the entry's hash proves, never written out (ADR 0042).
        after.put(
                "confirmed",
                open.stream().map(Invoices.ValueDoubt::withoutValue).distinct().toList());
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

    private record Held(UUID documentId, String salt, boolean checked) {}
}
