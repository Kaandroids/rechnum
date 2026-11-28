package de.rechnum.invoice;

import de.rechnum.audit.AuditEvent;
import de.rechnum.organization.CurrentMember;
import java.util.List;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * A person's choice of a position's account and booking key (ADR 0053): it stands, no later assignment overwrites it
 * while the position says the same, and it is what learning uses. Only a key that does not fit the invoice is doubtful
 * then; the account is the person's, not the model's guess.
 */
@Component
class AccountChoices {

    private final JdbcClient jdbc;
    private final PositionAccounts positionAccounts;
    private final UsableAccounts usable;
    private final CurrentMember member;
    private final ApplicationEventPublisher events;

    AccountChoices(
            JdbcClient jdbc,
            PositionAccounts positionAccounts,
            UsableAccounts usable,
            CurrentMember member,
            ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.positionAccounts = positionAccounts;
        this.usable = usable;
        this.member = member;
        this.events = events;
    }

    /**
     * @param place the position's, in call C's list
     * @param bookingKey DATEV's three-digit tax key; null for none
     * @throws InvoiceNotFoundException if the organization has no such invoice outside the trash
     * @throws InvoiceCheckedException if the invoice is checked
     * @throws ResponseStatusException 404 for no such position, 422 for an account the chart in use does not have or
     *     does not use
     */
    @Transactional
    void choose(UUID invoiceId, int place, String account, @Nullable String bookingKey, UUID userId) {
        var organizationId = member.organizationId();
        // Held as a person's change holds it: an assignment's end waits, then finds the person's account and leaves it.
        var invoice = jdbc.sql("""
                        select i.tax_case, i.checked_at is not null as checked from invoices i
                        join document_standing d on d.tenant_id = i.tenant_id and d.id = i.document_id
                        where i.tenant_id = ? and i.id = ? and d.discarded_at is null
                        for update of i""")
                .params(organizationId, invoiceId)
                .query((row, number) -> new Held(row.getString("tax_case"), row.getBoolean("checked")))
                .optional()
                .orElseThrow(InvoiceNotFoundException::new);
        // A checked invoice keeps the accounts it was checked with (ADR 0046, GoBD).
        if (invoice.checked()) {
            throw new InvoiceCheckedException("The invoice is checked");
        }
        var position = positionAccounts.positions(invoiceId).get(place);
        if (position == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No such position");
        }
        var chosen = usable.find(organizationId, account)
                .orElseThrow(() -> new ResponseStatusException(
                        HttpStatus.UNPROCESSABLE_CONTENT, "The chart of accounts in use has no such account to use"));
        var kind = jdbc.sql("select value from invoice_fields where invoice_id = ? and field = 'document.kind'")
                .param(invoiceId)
                .query(String.class)
                .optional()
                .orElse(null);
        // A self-billing credit note is the organization's sale (ADR 0053), as the assignment takes it.
        var fits = BookingKeys.fits(
                "GUTSCHRIFT".equals(kind), invoice.taxCase(), chosen.automatic(), position.get("rate"), bookingKey);
        var doubts = fits ? List.<String>of() : List.of("KEY_DOES_NOT_FIT");
        var before = positionAccounts.accounts(invoiceId);
        // The analysis's confidence and reason of its own proposal stay for tracing; for a position it gave none, none.
        jdbc.sql("""
                        insert into invoice_position_accounts
                            (tenant_id, invoice_id, place, position_hash, account, booking_key, confidence, reason,
                             doubts, minimum_threshold, chosen_by)
                        select ?, i.id, ?, ?, ?, ?, 0, '', ?, i.minimum_threshold, ? from invoices i where i.id = ?
                        on conflict (invoice_id, place) do update set
                            position_hash = excluded.position_hash, account = excluded.account,
                            booking_key = excluded.booking_key, doubts = excluded.doubts,
                            chosen_by = excluded.chosen_by, chosen_at = now()""")
                .params(
                        organizationId,
                        place,
                        PositionAccounts.hash(position),
                        chosen.number(),
                        bookingKey,
                        doubts.toArray(String[]::new),
                        userId,
                        invoiceId)
                .update();
        var after = positionAccounts.accounts(invoiceId);
        if (!after.equals(before)) {
            events.publishEvent(new AuditEvent(
                    organizationId,
                    userId,
                    member.role(),
                    "invoice.account_chosen",
                    new AuditEvent.Target("invoice", invoiceId),
                    before.isEmpty() ? null : before,
                    after));
        }
    }

    private record Held(@Nullable String taxCase, boolean checked) {}
}
