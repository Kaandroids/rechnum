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
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.stream.Collectors;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.ObjectReader;
import tools.jackson.databind.json.JsonMapper;

/**
 * The accounts of an invoice's positions (ADR 0053). Each is kept for the position as it stood when it was chosen: one
 * a person changed since is no longer its account.
 */
@Component
public class PositionAccounts {

    private static final TypeReference<List<Candidate>> CANDIDATES = new TypeReference<>() {};

    /**
     * How many of a counterparty's earlier choices learning compares, the latest first: enough for what an organization
     * books from one supplier, and no more work for a supplier it has bought from for years.
     */
    static final int MOST_EARLIER = 500;

    private final JdbcClient jdbc;
    private final ApplicationEventPublisher events;
    private final JsonMapper json;
    private final ObjectReader candidates;

    PositionAccounts(JdbcClient jdbc, ApplicationEventPublisher events, JsonMapper json) {
        this.jdbc = jdbc;
        this.events = events;
        this.json = json;
        // Candidates kept before they said whether a person chose them before (#460) say nothing of it: none.
        this.candidates = json.readerFor(CANDIDATES).without(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES);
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
     * a checked invoice none, and to a position none that says otherwise than when the assignment took it. An account a
     * person chose for the position as it says now stands (ADR 0053).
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
            taken += jdbc.sql("""
                            insert into invoice_position_accounts
                                (tenant_id, invoice_id, place, position_hash, account, booking_key, confidence, reason,
                                 doubts, minimum_threshold, run_id, description, description_hash, candidates,
                                 automatic)
                            values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, cast(? as jsonb), ?)
                            on conflict (invoice_id, place) do update set
                                position_hash = excluded.position_hash, account = excluded.account,
                                booking_key = excluded.booking_key,
                                confidence = excluded.confidence, reason = excluded.reason, doubts = excluded.doubts,
                                minimum_threshold = excluded.minimum_threshold, run_id = excluded.run_id,
                                description = excluded.description, description_hash = excluded.description_hash,
                                candidates = excluded.candidates,
                                automatic = excluded.automatic, chosen_by = null, chosen_at = now(), current = true
                            where invoice_position_accounts.chosen_by is null
                                or invoice_position_accounts.position_hash <> excluded.position_hash""")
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
                            runId,
                            one.description(),
                            one.descriptionHash(),
                            json.writeValueAsString(one.candidates()),
                            one.automatic())
                    .update();
            // A person's account for the position as it says now stands; what the analysis thought of it is kept
            // where it had none yet, as for one chosen right after a change: what learning compares it by.
            jdbc.sql("""
                            update invoice_position_accounts
                            set description = ?, description_hash = ?, candidates = cast(? as jsonb)
                            where invoice_id = ? and place = ? and chosen_by is not null and position_hash = ?
                              and description_hash is null""")
                    .params(
                            one.description(),
                            one.descriptionHash(),
                            json.writeValueAsString(one.candidates()),
                            invoice.id(),
                            one.place(),
                            hash(now))
                    .update();
        }
        // The keys people chose, as their position stands, against the invoice the run took.
        judgeChoices(invoice.id());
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
                        select place, position_hash, account, booking_key, confidence, reason, doubts, description,
                               candidates::text as candidates, chosen_by is not null as by_a_person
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
                                    List.of((String[]) row.getArray("doubts").getArray()),
                                    Doubts.stopping(List.of(
                                            (String[]) row.getArray("doubts").getArray())),
                                    row.getString("description"),
                                    candidates.readValue(row.getString("candidates")),
                                    row.getBoolean("by_a_person"));
                })
                .list()
                .stream()
                .filter(account -> account != null)
                .toList();
    }

    /**
     * Keeps whether each account still belongs to its position as the invoice now has it, so the list reads in SQL what
     * {@link #of} computes (#491). In the caller's transaction and organization, after the invoice's values are
     * written.
     */
    void markCurrent(UUID invoiceId) {
        var standing = Invoices.positions(values(invoiceId));
        jdbc
                .sql("select place, position_hash, current from invoice_position_accounts where invoice_id = ?")
                .param(invoiceId)
                .query((row, number) -> {
                    var now = standing.get(row.getInt("place"));
                    var current = now != null && hash(now).equals(row.getString("position_hash"));
                    return current == row.getBoolean("current") ? null : Map.entry(row.getInt("place"), current);
                })
                .list()
                .stream()
                .filter(changed -> changed != null)
                .forEach(changed -> jdbc.sql(
                                "update invoice_position_accounts set current = ? where invoice_id = ? and place = ?")
                        .params(changed.getValue(), invoiceId, changed.getKey())
                        .update());
    }

    /**
     * Judges the keys people chose again (ADR 0053): the invoice's tax case, kind and rates may have changed since, so
     * a key that fitted may no longer, and one that did not may now. In the caller's transaction and organization.
     */
    void judgeChoices(UUID invoiceId) {
        var invoice = jdbc.sql("""
                        select i.tax_case, coalesce(s.small_business, false) as small_business from invoices i
                        left join small_business_standing s on s.tenant_id = i.tenant_id
                        where i.id = ?""")
                .param(invoiceId)
                .query((row, number) -> new Judged(row.getString("tax_case"), row.getBoolean("small_business")))
                .optional()
                .orElse(new Judged(null, false));
        var values = values(invoiceId);
        var standing = Invoices.positions(values);
        jdbc
                .sql("""
                        select place, position_hash, booking_key, automatic, doubts from invoice_position_accounts
                        where invoice_id = ? and chosen_by is not null""")
                .param(invoiceId)
                .query((row, number) -> {
                    var place = row.getInt("place");
                    var now = standing.get(place);
                    // One for what the position said before is no longer its account: nothing to judge.
                    if (now == null || !hash(now).equals(row.getString("position_hash"))) {
                        return null;
                    }
                    var doubts = BookingKeys.doubts(
                            values,
                            place,
                            invoice.taxCase(),
                            invoice.smallBusiness(),
                            row.getBoolean("automatic"),
                            row.getString("booking_key"));
                    var before = List.of((String[]) row.getArray("doubts").getArray());
                    return doubts.equals(before) ? null : Map.entry(place, doubts);
                })
                .list()
                .stream()
                .filter(changed -> changed != null)
                .forEach(changed -> jdbc.sql(
                                "update invoice_position_accounts set doubts = ? where invoice_id = ? and place = ?")
                        .params(changed.getValue().toArray(String[]::new), invoiceId, changed.getKey())
                        .update());
    }

    /**
     * Whether a position's account needs a person before the invoice can be checked (ADR 0053, 0062): one has a doubt
     * that stops it, such as no account or one the organization does not use, the assignment waits for the reading's
     * doubts to be cleared (#433) or is still under way, or it ended and left a position without an account. Decided by
     * the product owner on 2026-11-28; the organization is to set these conditions itself later (#492).
     *
     * @param accounts as {@link #of} gives them
     * @param places the places of the positions the invoice has now
     */
    static boolean needAction(List<PositionAccount> accounts, Set<Integer> places, AccountAssignment.State state) {
        // An account chosen with little confidence, or none of the candidates, is information only (ADR 0062).
        if (accounts.stream().anyMatch(account -> !account.stops().isEmpty())) {
            return true;
        }
        return switch (state) {
            case WAITING, RUNNING -> true;
            case DONE, FAILED -> {
                var assigned = accounts.stream()
                        .filter(account -> account.account() != null)
                        .map(PositionAccount::place)
                        .collect(Collectors.toSet());
                yield !assigned.containsAll(places);
            }
            // No assignment ran, as for an invoice recorded before every organization booked with a chart.
            case NONE -> false;
        };
    }

    /**
     * Why an account is doubtful: there is none, it is none of the candidates, the organization has no such account to
     * use, or the model is less sure of it than the organization's minimum (ADR 0041); and why its booking key is, as
     * the rule that set it says. Only the minimum judges it; the confidences of accounts do not enter the invoice's
     * average.
     */
    static List<String> doubts(Chosen chosen, int minimum) {
        if (chosen.account() == null) {
            return List.of(AccountDoubt.NO_ACCOUNT.name());
        }
        var doubts = new ArrayList<String>();
        if (chosen.outsideCandidates()) {
            doubts.add(AccountDoubt.OUTSIDE_CANDIDATES.name());
        }
        if (!chosen.inChart()) {
            doubts.add(AccountDoubt.NOT_IN_CHART.name());
        }
        if (chosen.confidence() < minimum) {
            doubts.add(AccountDoubt.LOW_CONFIDENCE.name());
        }
        doubts.addAll(chosen.keyDoubts());
        return doubts;
    }

    Map<Integer, Map<String, String>> positions(UUID invoiceId) {
        return Invoices.positions(values(invoiceId));
    }

    /** The invoice's values as data, by field, as {@link #of} takes them. */
    Map<String, String> values(UUID invoiceId) {
        var values = new TreeMap<String, String>();
        jdbc.sql("select field, value from invoice_fields where invoice_id = ? and value is not null")
                .param(invoiceId)
                .query((row, number) -> values.put(row.getString("field"), row.getString("value")))
                .list();
        return values;
    }

    /**
     * Each position's account, booking key, confidence and the run that chose it, by place, as the audit entry keeps
     * them.
     */
    Map<String, Object> accounts(UUID invoiceId) {
        var accounts = new LinkedHashMap<String, Object>();
        jdbc.sql("""
                        select place, account, booking_key, confidence, run_id, chosen_by from invoice_position_accounts
                        where invoice_id = ? order by place""")
                .param(invoiceId)
                .query((row, number) -> {
                    var account = new LinkedHashMap<String, Object>();
                    account.put("account", row.getString("account"));
                    account.put("bookingKey", row.getString("booking_key"));
                    account.put("confidence", row.getInt("confidence"));
                    var run = row.getObject("run_id", UUID.class);
                    var person = row.getObject("chosen_by", UUID.class);
                    account.put("run", run == null ? null : run.toString());
                    account.put("chosenBy", person == null ? null : person.toString());
                    return accounts.put(String.valueOf(row.getInt("place")), account);
                })
                .list();
        return accounts;
    }

    // In the parts' order, so the same position is always the same hash.
    static String hash(Map<String, String> parts) {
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
     * @param description how the analysis described the position; null where it gave none
     * @param descriptionHash the hash its vector is kept by with the document; null where it gave none
     * @param candidates the accounts it chose among
     * @param automatic the account is an automatic one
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
            List<String> keyDoubts,
            @Nullable String description,
            @Nullable String descriptionHash,
            List<Candidate> candidates,
            boolean automatic) {

        public Chosen {
            keyDoubts = List.copyOf(keyDoubts);
            candidates = List.copyOf(candidates);
        }
    }

    /**
     * The accounts people chose themselves for positions of the same counterparty's other invoices (ADR 0053): what
     * learning offers again for a similar position. Only a person's choice teaches; an invoice checked as the analysis
     * proposed does not. The same counterparty is the same VAT ID where both invoices print one, and the same name,
     * written alike, otherwise. In the caller's transaction and organization.
     *
     * @param documentId the document whose positions look for them: its own choices are not earlier ones
     * @param vatId the counterparty's, as data; null where the invoice prints none
     * @param name the counterparty's; null where the invoice prints none
     * @return each with the document and description hash its position's vector is kept by
     */
    public List<EarlierChoice> earlierChoices(
            UUID organizationId, UUID documentId, @Nullable String vatId, @Nullable String name) {
        var vat = vatId == null ? null : vatId.replaceAll("\\s", "").toUpperCase(Locale.ROOT);
        var written = name == null ? null : written(name);
        if (vat == null && written == null) {
            return List.of();
        }
        // An account a person chose for what a position said before stands until the new proposal, which the change
        // starts at once, takes its place.
        return jdbc.sql("""
                        select i.document_id, a.description_hash, a.account
                        from invoice_position_accounts a
                        join invoices i on i.tenant_id = a.tenant_id and i.id = a.invoice_id
                        join document_standing d on d.tenant_id = i.tenant_id and d.id = i.document_id
                        left join invoice_fields v on v.tenant_id = i.tenant_id and v.invoice_id = i.id
                            and v.field = 'sender.vatId'
                        left join invoice_fields n on n.tenant_id = i.tenant_id and n.invoice_id = i.id
                            and n.field = 'sender.name'
                        where a.tenant_id = :organization and a.chosen_by is not null and a.account is not null
                          and a.description_hash is not null and i.document_id <> :document
                          and d.discarded_at is null
                          and case when cast(:vat as text) is not null and v.value is not null
                                   then upper(regexp_replace(v.value, '\\s', '', 'g')) = :vat
                                   else lower(btrim(regexp_replace(n.value, '\\s+', ' ', 'g'))) = :name end
                        order by a.chosen_at desc limit :most""")
                .param("organization", organizationId)
                .param("document", documentId)
                .param("vat", vat)
                .param("name", written)
                .param("most", MOST_EARLIER)
                .query((row, number) -> new EarlierChoice(
                        row.getObject("document_id", UUID.class),
                        row.getString("description_hash"),
                        row.getString("account")))
                .list();
    }

    // A name as written, whatever its case and spacing: "Kaiser  Bürobedarf GmbH" is "kaiser bürobedarf gmbh".
    private static String written(String name) {
        return name.strip().replaceAll("\\s+", " ").toLowerCase(Locale.ROOT);
    }

    /**
     * An account a person chose for an earlier position.
     *
     * @param documentId the document of its invoice
     * @param descriptionHash the hash of the position's description, by which its vector is kept with the document
     */
    public record EarlierChoice(UUID documentId, String descriptionHash, String account) {}

    /**
     * An account the assignment chose among.
     *
     * @param similarity of the account and the position's description, in percent
     */
    public record Candidate(String account, int similarity, boolean earlier) {}

    /**
     * A position's account as the invoice window shows it.
     *
     * @param account null when none of the candidates fits
     * @param bookingKey DATEV's three-digit tax key (Steuerschlüssel); null for an automatic account, an invoice
     *     without input tax, or where the rule cannot tell, which a doubt then says
     * @param confidence the model's, from 0 to 100
     * @param reason why the model chose it, in German
     * @param doubts why it is doubtful; empty if it is not
     * @param stops those of its doubts that stop the invoice (ADR 0062); the others are information
     * @param description how the analysis described the position, for "Warum?"; null where it gave none
     * @param candidates the accounts it chose among, the nearest first; none for an account a person chose alone
     * @param chosenByPerson a person chose the account and key: it stands, and the confidence and reason are the
     *     analysis's of its own proposal
     */
    record PositionAccount(
            int place,
            @Schema(types = {"string", "null"}) @Nullable String account,
            @Schema(types = {"string", "null"}) @Nullable String bookingKey,
            int confidence,
            String reason,
            List<String> doubts,
            List<String> stops,
            @Schema(types = {"string", "null"}) @Nullable String description,
            List<Candidate> candidates,
            boolean chosenByPerson) {}

    private record Invoice(UUID id, int minimumThreshold, boolean checked) {}

    /**
     * What a person's key is judged by besides the values: the tax case, and whether the organization is a small
     * business.
     */
    private record Judged(@Nullable String taxCase, boolean smallBusiness) {}
}
