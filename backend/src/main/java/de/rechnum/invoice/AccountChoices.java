package de.rechnum.invoice;

import de.rechnum.audit.AuditEvent;
import de.rechnum.organization.CurrentMember;
import java.util.LinkedHashMap;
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
    void choose(
            UUID invoiceId,
            int place,
            String account,
            @Nullable String bookingKey,
            @Nullable ChangeReason reason,
            @Nullable String reasonText,
            UUID userId) {
        var organizationId = member.organizationId();
        // Held as a person's change holds it: an assignment's end waits, then finds the person's account and leaves it.
        var invoice = jdbc.sql("""
                        select i.tax_case, i.checked_at is not null as checked, i.values_salt,
                            coalesce(s.small_business, false) as small_business
                        from invoices i
                        left join small_business_standing s on s.tenant_id = i.tenant_id
                        join document_standing d on d.tenant_id = i.tenant_id and d.id = i.document_id
                        where i.tenant_id = ? and i.id = ? and d.discarded_at is null
                        for update of i""")
                .params(organizationId, invoiceId)
                .query((row, number) -> new Held(
                        row.getString("tax_case"),
                        row.getBoolean("checked"),
                        row.getBoolean("small_business"),
                        row.getString("values_salt")))
                .optional()
                .orElseThrow(InvoiceNotFoundException::new);
        // A checked invoice keeps the accounts it was checked with (ADR 0046, GoBD).
        if (invoice.checked()) {
            throw new InvoiceCheckedException("The invoice is checked");
        }
        var values = positionAccounts.values(invoiceId);
        var position = Invoices.positions(values).get(place);
        if (position == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No such position");
        }
        var chosen = usable.find(organizationId, account)
                .orElseThrow(() -> new ResponseStatusException(
                        HttpStatus.UNPROCESSABLE_CONTENT, "The chart of accounts in use has no such account to use"));
        var doubts = BookingKeys.doubts(
                values, place, invoice.taxCase(), invoice.smallBusiness(), chosen.automatic(), bookingKey);
        var before = positionAccounts.accounts(invoiceId);
        // The analysis's proposal for the position as it says now stays for tracing, its confidence, reason and
        // "Warum?"; one for what it said before is not this position's: none, as for a position it gave none.
        jdbc.sql("""
                        insert into invoice_position_accounts
                            (tenant_id, invoice_id, place, position_hash, account, booking_key, confidence, reason,
                             doubts, minimum_threshold, automatic, chosen_by)
                        select ?, i.id, ?, ?, ?, ?, 0, '', ?, i.minimum_threshold, ?, ? from invoices i where i.id = ?
                        on conflict (invoice_id, place) do update set
                            account = excluded.account, booking_key = excluded.booking_key, doubts = excluded.doubts,
                            automatic = excluded.automatic, chosen_by = excluded.chosen_by, chosen_at = now(),
                            current = true,
                            confidence = case when invoice_position_accounts.position_hash = excluded.position_hash
                                then invoice_position_accounts.confidence else 0 end,
                            reason = case when invoice_position_accounts.position_hash = excluded.position_hash
                                then invoice_position_accounts.reason else '' end,
                            description = case when invoice_position_accounts.position_hash = excluded.position_hash
                                then invoice_position_accounts.description end,
                            description_hash = case when invoice_position_accounts.position_hash = excluded.position_hash
                                then invoice_position_accounts.description_hash end,
                            candidates = case when invoice_position_accounts.position_hash = excluded.position_hash
                                then invoice_position_accounts.candidates else '[]' end,
                            run_id = case when invoice_position_accounts.position_hash = excluded.position_hash
                                then invoice_position_accounts.run_id end,
                            position_hash = excluded.position_hash""")
                .params(
                        organizationId,
                        place,
                        PositionAccounts.hash(position),
                        chosen.number(),
                        bookingKey,
                        doubts.toArray(String[]::new),
                        chosen.automatic(),
                        userId,
                        invoiceId)
                .update();
        var after = positionAccounts.accounts(invoiceId);
        if (!after.equals(before)) {
            // Why, as for a change of values: the person's own words proven by their hash (ADR 0045).
            var said = new LinkedHashMap<String, @Nullable Object>(after);
            said.put("reason", reason == null ? null : reason.name());
            said.put("reasonTextHash", reasonText == null ? null : Invoices.hash(invoice.salt(), reasonText));
            events.publishEvent(new AuditEvent(
                    organizationId,
                    userId,
                    member.role(),
                    "invoice.account_chosen",
                    new AuditEvent.Target("invoice", invoiceId),
                    before.isEmpty() ? null : before,
                    said));
        }
    }

    private record Held(@Nullable String taxCase, boolean checked, boolean smallBusiness, String salt) {}
}
