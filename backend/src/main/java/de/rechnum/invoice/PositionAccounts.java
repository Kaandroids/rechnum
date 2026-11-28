package de.rechnum.invoice;

import de.rechnum.audit.AuditEvent;
import io.swagger.v3.oas.annotations.media.Schema;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * The accounts of an invoice's positions (ADR 0053). Each is kept for the position as it stood when it was chosen: one
 * a person changed since is no longer its account.
 */
@Component
public class PositionAccounts {

    private final JdbcClient jdbc;
    private final ApplicationEventPublisher events;

    PositionAccounts(JdbcClient jdbc, ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.events = events;
    }

    /**
     * Locks the document's invoice, as a person's change or check does before it stops a run: an assignment's end takes
     * it before its run, so the two never wait for each other. In the caller's transaction.
     */
    public void hold(UUID organizationId, UUID documentId) {
        jdbc.sql("select id from invoices where tenant_id = ? and document_id = ? for update")
                .params(organizationId, documentId)
                .query(UUID.class)
                .optional();
    }

    /**
     * Takes the accounts an assignment chose, with its audit entry (ADR 0016), which names no person and holds the
     * accounts but not the reasons, which may repeat what a position says. A late answer is not applied (ADR 0053): to
     * a checked invoice none, and to a position none that says otherwise than when the assignment took it.
     *
     * <p>In the caller's transaction and in the organization row-level security is set to there: the run's end and its
     * accounts are committed together, or neither.
     *
     * @param runId the assignment's run
     * @return how many positions took their account
     */
    public int assign(UUID organizationId, UUID documentId, UUID runId, List<Chosen> chosen) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("Accounts are assigned in the transaction that ends their run");
        }
        // Locked as a person's change locks it: the positions compared stay as they are until the commit.
        var invoice = jdbc.sql("""
                        select id, minimum_threshold, checked_at is not null as checked from invoices
                        where tenant_id = ? and document_id = ? for update""")
                .params(organizationId, documentId)
                .query((row, number) -> new Invoice(
                        row.getObject("id", UUID.class), row.getInt("minimum_threshold"), row.getBoolean("checked")))
                .optional()
                .orElse(null);
        // A checked invoice keeps the accounts it was checked with (ADR 0046, GoBD).
        if (invoice == null || invoice.checked()) {
            return 0;
        }
        var standing = positions(invoice.id());
        // The run in each place's entry: an account chosen again, the same or not, is a change of its own.
        var before = accounts(invoice.id());
        var taken = 0;
        for (var one : chosen) {
            var now = standing.get(one.place());
            if (!one.parts().equals(now)) {
                continue;
            }
            jdbc.sql("""
                            insert into invoice_position_accounts
                                (tenant_id, invoice_id, place, position_hash, account, booking_key, confidence, reason,
                                 doubts, minimum_threshold, run_id)
                            values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                            on conflict (invoice_id, place) do update set
                                position_hash = excluded.position_hash, account = excluded.account,
                                booking_key = excluded.booking_key,
                                confidence = excluded.confidence, reason = excluded.reason, doubts = excluded.doubts,
                                minimum_threshold = excluded.minimum_threshold, run_id = excluded.run_id,
                                chosen_at = now()""")
                    .params(
                            organizationId,
                            invoice.id(),
                            one.place(),
                            hash(now),
                            one.account(),
                            one.bookingKey(),
                            one.confidence(),
                            one.reason(),
                            doubts(one, invoice.minimumThreshold()).toArray(String[]::new),
                            invoice.minimumThreshold(),
                            runId)
                    .update();
            taken++;
        }
        var after = accounts(invoice.id());
        if (!after.equals(before)) {
            events.publishEvent(new AuditEvent(
                    organizationId,
                    null,
                    null,
                    "invoice.accounts_assigned",
                    new AuditEvent.Target("invoice", invoice.id()),
                    before.isEmpty() ? null : before,
                    after));
        }
        return taken;
    }

    /**
     * The accounts of the positions that still stand as they were chosen for, by place. In the caller's transaction and
     * in the given organization.
     */
    List<PositionAccount> of(UUID invoiceId, Map<String, String> values) {
        var standing = Invoices.positions(values);
        return jdbc
                .sql("""
                        select place, position_hash, account, booking_key, confidence, reason, doubts
                        from invoice_position_accounts where invoice_id = ? order by place""")
                .param(invoiceId)
                .query((row, number) -> {
                    var now = standing.get(row.getInt("place"));
                    return now == null || !hash(now).equals(row.getString("position_hash"))
                            ? null
                            : new PositionAccount(
                                    row.getInt("place"),
                                    row.getString("account"),
                                    row.getString("booking_key"),
                                    row.getInt("confidence"),
                                    row.getString("reason"),
                                    List.of((String[]) row.getArray("doubts").getArray()));
                })
                .list()
                .stream()
                .filter(account -> account != null)
                .toList();
    }

    /**
     * Why an account is doubtful: there is none, it is none of the candidates, the organization has no such account to
     * use, or the model is less sure of it than the organization's minimum (ADR 0041); and why its booking key is, as
     * the rule that set it says. Only the minimum judges it; the confidences of accounts do not enter the invoice's
     * average.
     */
    static List<String> doubts(Chosen chosen, int minimum) {
        if (chosen.account() == null) {
            return List.of("NO_ACCOUNT");
        }
        var doubts = new ArrayList<String>();
        if (chosen.outsideCandidates()) {
            doubts.add("OUTSIDE_CANDIDATES");
        }
        if (!chosen.inChart()) {
            doubts.add("NOT_IN_CHART");
        }
        if (chosen.confidence() < minimum) {
            doubts.add("LOW_CONFIDENCE");
        }
        doubts.addAll(chosen.keyDoubts());
        return doubts;
    }

    private Map<Integer, Map<String, String>> positions(UUID invoiceId) {
        var values = new TreeMap<String, String>();
        jdbc.sql("select field, value from invoice_fields where invoice_id = ? and value is not null")
                .param(invoiceId)
                .query((row, number) -> values.put(row.getString("field"), row.getString("value")))
                .list();
        return Invoices.positions(values);
    }

    /**
     * Each position's account, booking key, confidence and the run that chose it, by place, as the audit entry keeps
     * them.
     */
    private Map<String, Object> accounts(UUID invoiceId) {
        var accounts = new LinkedHashMap<String, Object>();
        jdbc.sql("""
                        select place, account, booking_key, confidence, run_id from invoice_position_accounts
                        where invoice_id = ? order by place""")
                .param(invoiceId)
                .query((row, number) -> {
                    var account = new LinkedHashMap<String, Object>();
                    account.put("account", row.getString("account"));
                    account.put("bookingKey", row.getString("booking_key"));
                    account.put("confidence", row.getInt("confidence"));
                    account.put("run", row.getObject("run_id", UUID.class).toString());
                    return accounts.put(String.valueOf(row.getInt("place")), account);
                })
                .list();
        return accounts;
    }

    // In the parts' order, so the same position is always the same hash.
    private static String hash(Map<String, String> parts) {
        var text = new StringBuilder();
        new TreeMap<>(parts)
                .forEach((part, value) -> text.append(part.length())
                        .append(':')
                        .append(part)
                        .append(value.length())
                        .append(':')
                        .append(value));
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256")
                            .digest(text.toString().getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("Every Java platform has SHA-256", e);
        }
    }

    /**
     * What an assignment chose for a position.
     *
     * @param parts the position as the assignment took it: its account is taken only while it still says so
     * @param account null when none of the candidates fits
     * @param outsideCandidates the account is none of the position's candidates
     * @param inChart the account is one the organization uses
     * @param bookingKey DATEV's tax key the rule set; null for none
     * @param keyDoubts why the rule's key is doubtful, as it named it
     */
    public record Chosen(
            int place,
            Map<String, String> parts,
            @Nullable String account,
            int confidence,
            String reason,
            boolean outsideCandidates,
            boolean inChart,
            @Nullable String bookingKey,
            List<String> keyDoubts) {

        public Chosen {
            keyDoubts = List.copyOf(keyDoubts);
        }
    }

    /**
     * A position's account as the invoice window shows it.
     *
     * @param account null when none of the candidates fits
     * @param bookingKey DATEV's three-digit tax key (Steuerschlüssel); null for an automatic account, an invoice
     *     without input tax, or where the rule cannot tell, which a doubt then says
     * @param confidence the model's, from 0 to 100
     * @param reason why the model chose it, in German
     * @param doubts why it is doubtful; empty if it is not
     */
    record PositionAccount(
            int place,
            @Schema(types = {"string", "null"}) @Nullable String account,
            @Schema(types = {"string", "null"}) @Nullable String bookingKey,
            int confidence,
            String reason,
            List<String> doubts) {}

    private record Invoice(UUID id, int minimumThreshold, boolean checked) {}
}
