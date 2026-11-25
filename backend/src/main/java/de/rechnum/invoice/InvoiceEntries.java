package de.rechnum.invoice;

import de.rechnum.document.Documents;
import de.rechnum.organization.CurrentMember;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * An invoice a person enters by hand for a document the analysis cannot read (#348, ADR 0049). The values are
 * corrections of an empty reading: judged by the analysis's rules, and kept as the invoice's history, so a later run
 * applies them too.
 */
@Component
class InvoiceEntries {

    /** What an invoice needs at least: what tells it from others (ADR 0047). */
    static final List<String> REQUIRED = List.of("identity.invoiceNumber", "identity.invoiceDate", "sender.name");

    private final JdbcClient jdbc;
    private final Invoices invoices;
    private final InvoiceJudge judge;
    private final Documents documents;
    private final CurrentMember member;

    InvoiceEntries(JdbcClient jdbc, Invoices invoices, InvoiceJudge judge, Documents documents, CurrentMember member) {
        this.jdbc = jdbc;
        this.invoices = invoices;
        this.judge = judge;
        this.documents = documents;
        this.member = member;
    }

    /**
     * @param values each field's text, by field such as {@code identity.invoiceNumber}; blank where not on the document
     * @return the invoice's id
     * @throws InvoiceNotFoundException if the organization has no such document
     * @throws InvoiceEntryException if the document is in the trash or in doubt, the analysis may still read it, or it
     *     has an invoice
     * @throws UnknownFieldException if a field is not one an invoice has
     * @throws InvoiceRepeatedException if the organization has this invoice already
     */
    @Transactional
    UUID enter(UUID documentId, Map<String, @Nullable String> values, UUID userId) {
        var organizationId = member.organizationId();
        // Held, as a run's end holds it: a run cannot record an invoice for it at the same moment.
        var document = documents.hold(documentId).orElseThrow(InvoiceNotFoundException::new);
        if (document.inTrash()) {
            throw new InvoiceEntryException("The document is in the trash");
        }
        if (document.inDoubt()) {
            throw new InvoiceEntryException("The document is in doubt as a copy");
        }
        if (!judge.enterableByHand(organizationId, documentId)) {
            throw new InvoiceEntryException("The analysis did not give up on the document");
        }
        var hasInvoice = jdbc.sql("select exists (select 1 from invoices where tenant_id = ? and document_id = ?)")
                .params(organizationId, documentId)
                .query(Boolean.class)
                .single();
        if (hasInvoice) {
            throw new InvoiceEntryException("The document has an invoice");
        }
        if (!judge.changeable(organizationId, documentId).containsAll(values.keySet())) {
            throw new UnknownFieldException();
        }
        var typed = new LinkedHashMap<String, @Nullable String>();
        values.forEach((field, text) -> {
            // Blank as a change takes it: no-break spaces too, which the analysis reads as nothing.
            if (!InvoiceChanges.blank(text)) {
                typed.put(field, text.strip());
            }
        });
        if (!typed.keySet().containsAll(REQUIRED)) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "An invoice needs its number, its date and its sender's name");
        }
        var invoice = judge.judge(organizationId, documentId, typed);
        // Not a second copy of an invoice the organization has (ADR 0047): the analysis would have stopped it too.
        var repeated = same(invoice).flatMap(same -> invoices.repeated(organizationId, documentId, same));
        if (repeated.isPresent()) {
            throw new InvoiceRepeatedException(repeated.get());
        }
        var id = invoices.record(invoice, userId, member.role());
        // The history of the invoice says who entered each value; a later run applies them over its reading.
        typed.forEach((field, text) ->
                jdbc.sql("""
                        insert into invoice_value_changes
                            (tenant_id, invoice_id, field, after_text, changed_by, entered_by_hand)
                        values (?, ?, ?, ?, ?, true)""").params(organizationId, id, field, text, userId).update());
        // It no longer waits for a person.
        documents.analysed(organizationId, documentId, null);
        return id;
    }

    /** What the entered invoice is told from others by, as data; none without a sender, number or date. */
    private static Optional<Invoices.SameInvoice> same(AnalysedInvoice invoice) {
        var values = new HashMap<String, String>();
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
                ? Optional.empty()
                : Optional.of(new Invoices.SameInvoice(vatId, taxNumber, name, number, date));
    }
}
