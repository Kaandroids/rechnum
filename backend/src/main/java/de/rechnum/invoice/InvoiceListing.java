package de.rechnum.invoice;

import de.rechnum.SearchTerms;
import de.rechnum.identity.Accounts;
import de.rechnum.organization.CurrentMember;
import io.swagger.v3.oas.annotations.media.Schema;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * Reads the current organization's invoices. An invoice whose document is in the trash is not among them: it leaves
 * with its document and comes back with it (ADR 0039). Each query names the organization, and row-level security keeps
 * the others' out as well (ADR 0020).
 */
@Service
class InvoiceListing {

    private static final ZoneId GERMANY = ZoneId.of("Europe/Berlin");

    // Call B's values a list row shows and is filtered by (ADR 0050), read or computed alike: a value a rule computed
    // is the invoice's as much as one read. A value that could not be read as data has none.
    private static final String FACTS = """
            left join lateral (
                select max(f.value) filter (where f.field = 'amounts.gross') as gross,
                       max(f.value) filter (where f.field = 'amounts.currency') as currency,
                       max(f.value) filter (where f.field = 'payment.dueDate') as due_date,
                       max(f.value) filter (where f.field = 'payment.discountDate') as discount_date,
                       max(f.value) filter (where f.field = 'payment.paid') as paid,
                       max(f.value) filter (where f.field = 'payment.method') as method
                from invoice_fields f
                where f.tenant_id = :organization and f.invoice_id = i.id
                  and f.field in ('amounts.gross', 'amounts.currency', 'payment.dueDate', 'payment.discountDate',
                                  'payment.paid', 'payment.method')
            ) a on true""";

    // How the payment stands on :today, the day in Germany (#429): paid, or to be collected by direct debit, as the
    // invoice says, neither of which anyone has to pay or can be late with; a refund is waited for,
    // never late; overdue after its due date; soon when the due date, or a cash discount still to take, is within a
    // week; else open.
    private static final String PAYMENT = """
            case when a.paid = 'PAID' then 'PAID'
                 when a.paid = 'COLLECTED' then 'COLLECTED'
                 when cast(a.gross as numeric) < 0 then 'OPEN'
                 when cast(a.due_date as date) < :today then 'OVERDUE'
                 when cast(a.due_date as date) <= :today + 7
                      or cast(a.discount_date as date) between :today and :today + 7 then 'SOON'
                 else 'OPEN' end""";

    // The invoices of the organization outside the trash, with their facts.
    private static final String FROM = """
            from document_standing d
            join invoices i on i.document_id = d.id and i.tenant_id = :organization
            """ + FACTS + """

            where d.tenant_id = :organization and d.discarded_at is null""";

    // A page of invoices first, in the order of their documents' arrival, filtered by their facts; then what each row
    // shows, read from the values of call A.
    private static final String PAGE = """
            select p.id, p.document_id, p.status, p.checked, p.uploaded_at, p.tax_case, p.gross, p.currency,
                   p.due_date, p.discount_date, p.method, p.payment, v.kind, v.number, v.invoice_date, v.sender,
                   cast(p.due_date as date) - :today as due_in, cast(p.discount_date as date) - :today as discount_in
            from (select i.id, i.document_id, """ + InvoiceView.JUDGED + """
                          as status, i.checked_at is not null as checked, d.uploaded_at, i.tax_case,
                         a.gross, a.currency, a.due_date, a.discount_date, a.method, %s as payment
                  """ + FROM + """
             and %s%s%s%s
                  order by d.uploaded_at desc, d.id desc
                  limit :limit) p
            left join lateral (
                select max(f.value) filter (where f.field = 'document.kind') as kind,
                       max(f.printed) filter (where f.field = 'identity.invoiceNumber') as number,
                       max(f.value) filter (where f.field = 'identity.invoiceDate') as invoice_date,
                       max(f.printed) filter (where f.field = 'sender.name') as sender
                from invoice_fields f
                where f.tenant_id = :organization and f.invoice_id = p.id
                  and f.field in ('document.kind', 'identity.invoiceNumber', 'identity.invoiceDate', 'sender.name')
            ) v on true
            order by p.uploaded_at desc, p.document_id desc""";

    private static final RowMapper<InvoiceSummary> SUMMARY = (row, number) -> new InvoiceSummary(
            row.getObject("id", UUID.class),
            row.getObject("document_id", UUID.class),
            row.getObject("uploaded_at", OffsetDateTime.class).toInstant(),
            InvoiceStatus.valueOf(row.getString("status")),
            row.getBoolean("checked"),
            row.getString("kind"),
            row.getString("number"),
            // Written by the normalisation as a date in ISO notation, or not at all.
            row.getString("invoice_date") == null ? null : LocalDate.parse(row.getString("invoice_date")),
            row.getString("sender"),
            row.getString("gross") == null ? null : new BigDecimal(row.getString("gross")),
            row.getString("currency"),
            row.getString("due_date") == null ? null : LocalDate.parse(row.getString("due_date")),
            row.getString("discount_date") == null ? null : LocalDate.parse(row.getString("discount_date")),
            row.getString("method"),
            Payment.valueOf(row.getString("payment")),
            row.getString("tax_case"),
            row.getObject("due_in", Integer.class),
            row.getObject("discount_in", Integer.class));

    private final JdbcClient jdbc;
    private final CurrentMember member;
    private final AccountAssignment assignment;
    private final PositionAccounts positionAccounts;
    private final Accounts accounts;
    private final JsonMapper json;
    private final Clock clock;

    InvoiceListing(
            JdbcClient jdbc,
            CurrentMember member,
            Accounts accounts,
            AccountAssignment assignment,
            PositionAccounts positionAccounts,
            JsonMapper json,
            Clock clock) {
        this.assignment = assignment;
        this.positionAccounts = positionAccounts;
        this.jdbc = jdbc;
        this.member = member;
        this.accounts = accounts;
        this.json = json;
        this.clock = clock;
    }

    // Due dates are German calendar days: an invoice due today is due until midnight in Germany.
    private LocalDate today() {
        return LocalDate.now(clock.withZone(GERMANY));
    }

    /**
     * In the order their documents arrived, newest first, as the inbox lists them; a page ends after {@code size}
     * invoices and names where the next one begins.
     */
    @Transactional(readOnly = true)
    InvoicePage page(InvoiceView view, @Nullable String query, Filters filters, @Nullable Cursor before, int size) {
        var search = Search.of(query);
        var statement = filters.bind(search.bind(jdbc.sql(PAGE.formatted(
                        PAYMENT,
                        view.condition,
                        search.condition(),
                        filters.condition(null),
                        before == null ? "" : " and (d.uploaded_at, d.id) < (:beforeAt, :beforeDocumentId)"))))
                .param("organization", member.organizationId())
                .param("today", today())
                .param("limit", size + 1);
        if (before != null) {
            statement = statement
                    .param("beforeAt", before.arrivedAt().atOffset(ZoneOffset.UTC))
                    .param("beforeDocumentId", before.documentId());
        }
        var found = statement.query(SUMMARY).list();
        var invoices = found.subList(0, Math.min(size, found.size()));
        var next = found.size() > size ? invoices.getLast() : null;
        return new InvoicePage(
                List.copyOf(invoices), next == null ? null : next.arrivedAt(), next == null ? null : next.documentId());
    }

    /**
     * How many invoices each view holds, with the search and the filters; and, in the view shown, how many each option
     * of a filter would find with the other filters as they are, and what those found come to in each currency (#429).
     */
    @Transactional(readOnly = true)
    InvoiceCounts counts(InvoiceView view, @Nullable String query, Filters filters) {
        var search = Search.of(query);
        // Each facet's options counted with the other facets' filters, so an option says what picking it would show.
        var views = counted(
                        """
                        select count(*) as all_invoices, count(*) filter (where %s) as action_needed %s%s%s""".formatted(
                                InvoiceView.ACTION_NEEDED.condition, FROM, search.condition(), filters.condition(null)),
                        search,
                        filters)
                .query((row, number) -> new long[] {row.getLong("all_invoices"), row.getLong("action_needed")})
                .single();
        var shown = " and " + view.condition + search.condition();
        var taxCases = new LinkedHashMap<String, Long>();
        counted(
                        "select i.tax_case, count(*) as found %s%s%s and i.tax_case is not null group by i.tax_case order by 1"
                                .formatted(FROM, shown, filters.condition(Filter.TAX_CASE)),
                        search,
                        filters)
                .query((row, number) -> taxCases.put(row.getString("tax_case"), row.getLong("found")))
                .list();
        var payments = new LinkedHashMap<String, Long>();
        counted(
                        "select payment, count(*) as found from (select %s as payment %s%s%s) p group by payment"
                                .formatted(PAYMENT, FROM, shown, filters.condition(Filter.PAYMENT)),
                        search,
                        filters)
                .query((row, number) -> payments.put(row.getString("payment"), row.getLong("found")))
                .list();
        var byPayment = new LinkedHashMap<String, Long>();
        for (var payment : Payment.values()) {
            byPayment.put(
                    payment.name(),
                    payment == Payment.OPEN
                            // Open as a filter: all not paid, so also those soon due or overdue.
                            ? payments.entrySet().stream()
                                    .filter(entry -> !entry.getKey().equals(Payment.PAID.name())
                                            && !entry.getKey().equals(Payment.COLLECTED.name()))
                                    .mapToLong(Map.Entry::getValue)
                                    .sum()
                            : payments.getOrDefault(payment.name(), 0L));
        }
        var currencies = new LinkedHashMap<String, Long>();
        counted("""
                        select count(*) filter (where %s) as euro, count(*) filter (where %s) as other %s%s%s""".formatted(EURO, OTHER_CURRENCY, FROM, shown, filters.condition(Filter.CURRENCY)), search, filters)
                .query((row, number) -> {
                    currencies.put(CurrencyFilter.EUR.name(), row.getLong("euro"));
                    currencies.put(CurrencyFilter.OTHER.name(), row.getLong("other"));
                    return currencies;
                })
                .single();
        // Gross, so credits and corrections, negative, are taken off. Amounts whose currency could not be read, such as
        // "$", are summed apart: never added to euro.
        var sums = counted("""
                        select a.currency, sum(cast(a.gross as numeric)) as amount %s%s%s
                          and a.gross is not null
                        group by a.currency
                        order by a.currency is distinct from 'EUR', a.currency is null, a.currency""".formatted(FROM, shown, filters.condition(null)), search, filters)
                .query((row, number) -> new Sum(row.getString("currency"), row.getBigDecimal("amount")))
                .list();
        return new InvoiceCounts(views[0], views[1], taxCases, byPayment, currencies, sums);
    }

    private JdbcClient.StatementSpec counted(String sql, Search search, Filters filters) {
        return filters.bind(search.bind(jdbc.sql(sql)))
                .param("organization", member.organizationId())
                .param("today", today());
    }

    /** One invoice with every value the analysis read and the evidence for it. */
    @Transactional(readOnly = true)
    InvoiceDetail one(UUID id) {
        var values = jdbc.sql("""
                        select field, printed, value, confidence, doubts, page, x, y, width, height
                        from invoice_fields
                        where tenant_id = :organization and invoice_id = :id and computed_rule is null
                        order by field""")
                .param("organization", member.organizationId())
                .param("id", id)
                .query((row, number) -> new InvoiceValue(
                        row.getString("field"),
                        row.getString("printed"),
                        row.getString("value"),
                        row.getInt("confidence"),
                        Arrays.asList((String[]) row.getArray("doubts").getArray()),
                        Doubts.stopping(
                                Arrays.asList((String[]) row.getArray("doubts").getArray())),
                        row.getObject("page", Integer.class) == null
                                ? null
                                : new Place(
                                        row.getInt("page"),
                                        row.getDouble("x"),
                                        row.getDouble("y"),
                                        row.getDouble("width"),
                                        row.getDouble("height"))))
                .list();
        var computed = jdbc.sql("""
                        select field, value, doubts, computed_rule, computed_from
                        from invoice_fields
                        where tenant_id = :organization and invoice_id = :id and computed_rule is not null
                        order by field""")
                .param("organization", member.organizationId())
                .param("id", id)
                .query((row, number) -> new ComputedValue(
                        row.getString("field"),
                        row.getString("value"),
                        row.getString("computed_rule"),
                        Arrays.asList((String[]) row.getArray("computed_from").getArray()),
                        Arrays.asList((String[]) row.getArray("doubts").getArray()),
                        Doubts.stopping(
                                Arrays.asList((String[]) row.getArray("doubts").getArray()))))
                .list();
        // Read together with the values, in one transaction: the run that rewrites them commits both or neither.
        return jdbc.sql("""
                        select i.id, i.document_id, d.file_name, d.uploaded_at, i.status, i.average_confidence,
                               i.average_threshold, i.minimum_threshold, i.service_date, i.service_from,
                               i.service_to, i.service_rule, i.checked_at, i.checked_by, i.tax_case,
                               i.tax_case_reasons::text as tax_case_reasons, i.open_doubts::text as open_doubts,
                               i.missing,
                               exists (select 1 from invoice_value_changes c
                                       where c.tenant_id = i.tenant_id and c.invoice_id = i.id
                                         and c.entered_by_hand) as entered_by_hand
                        from invoices i
                        join document_standing d on d.id = i.document_id and d.tenant_id = :organization
                        where i.tenant_id = :organization and i.id = :id and d.discarded_at is null""")
                .param("organization", member.organizationId())
                .param("id", id)
                .query((row, number) -> new Found(
                        new InvoiceDetail(
                                row.getObject("id", UUID.class),
                                row.getObject("document_id", UUID.class),
                                row.getString("file_name"),
                                row.getObject("uploaded_at", OffsetDateTime.class)
                                        .toInstant(),
                                InvoiceStatus.valueOf(row.getString("status")),
                                row.getInt("average_confidence"),
                                row.getInt("average_threshold"),
                                row.getInt("minimum_threshold"),
                                row.getString("service_rule") == null
                                        ? null
                                        : new Service(
                                                row.getObject("service_date", LocalDate.class),
                                                row.getObject("service_from", LocalDate.class),
                                                row.getObject("service_to", LocalDate.class),
                                                row.getString("service_rule")),
                                values,
                                computed,
                                taxCase(row.getString("tax_case"), row.getString("tax_case_reasons")),
                                List.<ValueChange>of(),
                                null,
                                null,
                                json.readValue(row.getString("open_doubts"), FIELD_DOUBTS),
                                List.of((String[]) row.getArray("missing").getArray()),
                                row.getBoolean("entered_by_hand"),
                                AccountAssignment.State.NONE,
                                List.<PositionAccounts.PositionAccount>of()),
                        row.getObject("checked_at", OffsetDateTime.class),
                        row.getObject("checked_by", UUID.class)))
                .optional()
                .map(found -> {
                    var detail = found.detail();
                    // Only for an invoice that is found: none is read for one gone or in the trash.
                    var standing = valuesByField(detail.values());
                    var accounts = positionAccounts.of(detail.id(), standing);
                    // By the reading alone, as the assignment waits for it (#433).
                    var state = assignment.of(
                            member.organizationId(), detail.documentId(), detail.status(), found.checkedAt() != null);
                    // A position's account to correct needs action too, as the list says (ADR 0053).
                    var status = found.checkedAt() == null
                                    && PositionAccounts.needAction(
                                            accounts,
                                            Invoices.positions(standing).keySet(),
                                            state == AccountAssignment.State.RUNNING
                                                    ? AccountAssignment.State.NONE
                                                    : state)
                            ? InvoiceStatus.ACTION_NEEDED
                            : detail.status();
                    var continuation = latestContinuation(id);
                    // Both or neither, as the table's constraint keeps them.
                    var checkedBy = found.checkedAt() == null ? null : found.checkedBy();
                    var people = Stream.of(checkedBy, continuation == null ? null : continuation.by())
                            .filter(Objects::nonNull)
                            .distinct()
                            .toList();
                    var profiles = this.accounts.profilesOf(people);
                    var members = member.membersAmong(people);
                    return new InvoiceDetail(
                            detail.id(),
                            detail.documentId(),
                            detail.fileName(),
                            detail.arrivedAt(),
                            status,
                            detail.averageConfidence(),
                            detail.averageThreshold(),
                            detail.minimumThreshold(),
                            detail.service(),
                            detail.values(),
                            detail.computed(),
                            detail.taxCase(),
                            changes(id),
                            checkedBy == null
                                    ? null
                                    : new Check(
                                            person(checkedBy, profiles, members),
                                            found.checkedAt().toInstant()),
                            continuation == null
                                    ? null
                                    : new Continuation(
                                            person(continuation.by(), profiles, members),
                                            continuation.at().toInstant(),
                                            continuation.note(),
                                            continuation.doubts().stream()
                                                    .map(Invoices.ValueDoubt::withoutValue)
                                                    .toList()),
                            // A checked invoice is not continued.
                            checkedBy == null ? detail.openDoubts() : List.of(),
                            detail.missing(),
                            detail.enteredByHand(),
                            state,
                            accounts);
                })
                .orElseThrow(InvoiceNotFoundException::new);
    }

    private static final TypeReference<List<Invoices.FieldDoubt>> FIELD_DOUBTS = new TypeReference<>() {};
    private static final TypeReference<List<Invoices.ValueDoubt>> VALUE_DOUBTS = new TypeReference<>() {};

    private record Found(
            InvoiceDetail detail,
            @Nullable OffsetDateTime checkedAt,
            @Nullable UUID checkedBy) {}

    /**
     * The invoice's latest continuation despite its doubts (ADR 0061), the one the invoice shows; the earlier ones are
     * kept beside it, and their confirmations count as much. Null if no one continued it.
     */
    private @Nullable ContinuationRow latestContinuation(UUID id) {
        return jdbc.sql("""
                        select continued_by, continued_at, note, doubts::text as doubts
                        from invoice_continuations
                        where tenant_id = :organization and invoice_id = :id
                        order by continued_at desc, id desc limit 1""")
                .param("organization", member.organizationId())
                .param("id", id)
                .query((row, number) -> new ContinuationRow(
                        row.getObject("continued_by", UUID.class),
                        row.getObject("continued_at", OffsetDateTime.class),
                        row.getString("note"),
                        json.readValue(row.getString("doubts"), VALUE_DOUBTS)))
                .optional()
                .orElse(null);
    }

    private record ContinuationRow(
            UUID by, OffsetDateTime at, @Nullable String note, List<Invoices.ValueDoubt> doubts) {}

    /** Each field's latest change by a person (ADR 0045), with who made it and why. */
    private List<ValueChange> changes(UUID id) {
        var rows = jdbc.sql("""
                        select distinct on (field) field, changed_by, changed_at, reason, reason_text,
                               entered_by_hand
                        from invoice_value_changes
                        where tenant_id = :organization and invoice_id = :id
                        order by field, changed_at desc, id desc""")
                .param("organization", member.organizationId())
                .param("id", id)
                .query((row, number) -> new ChangeRow(
                        row.getString("field"),
                        row.getObject("changed_by", UUID.class),
                        row.getObject("changed_at", OffsetDateTime.class).toInstant(),
                        row.getString("reason"),
                        row.getString("reason_text"),
                        row.getBoolean("entered_by_hand")))
                .list();
        var people = rows.stream().map(ChangeRow::changedBy).distinct().toList();
        var profiles = accounts.profilesOf(people);
        var members = member.membersAmong(people);
        return rows.stream()
                .map(row -> new ValueChange(
                        row.field(),
                        person(row.changedBy(), profiles, members),
                        row.changedAt(),
                        row.reason() == null ? null : ChangeReason.valueOf(row.reason()),
                        row.reasonText(),
                        row.enteredByHand()))
                .toList();
    }

    /**
     * Shown by name; the email address only for a current member without one, as the documents show people. A member
     * who has left is not to be reached through the invoices (GDPR Art. 5(1)(c)); a deleted account shows nothing.
     */
    private static ChangedBy person(UUID userId, Map<UUID, Accounts.Profile> profiles, Set<UUID> members) {
        var profile = profiles.get(userId);
        if (profile == null) {
            return new ChangedBy(null, null, null);
        }
        var name = profile.name();
        var named = name.firstName() != null || name.lastName() != null;
        return new ChangedBy(
                name.firstName(), name.lastName(), !named && members.contains(userId) ? profile.email() : null);
    }

    private record ChangeRow(
            String field,
            UUID changedBy,
            Instant changedAt,
            @Nullable String reason,
            @Nullable String reasonText,
            boolean enteredByHand) {}

    /**
     * How the payment of an invoice stands; as a filter, {@code OPEN} is every invoice not paid. Collected is to be
     * taken by direct debit: nobody pays it, and it is not late, though it is not paid yet.
     */
    enum Payment {
        OPEN,
        SOON,
        OVERDUE,
        COLLECTED,
        PAID
    }

    // In euro as read; in another one, or in one that could not be read, such as "$". An invoice without a gross amount
    // is in neither: it has no amount to be in a currency.
    private static final String EURO = "a.gross is not null and a.currency = 'EUR'";
    private static final String OTHER_CURRENCY = "a.gross is not null and a.currency is distinct from 'EUR'";

    /** Invoices in euro, or in another currency or one that could not be read. */
    enum CurrencyFilter {
        EUR,
        OTHER
    }

    private enum Filter {
        TAX_CASE,
        PAYMENT,
        CURRENCY
    }

    /**
     * What the list is narrowed to besides the view and the search (#429); each null where it narrows nothing.
     *
     * @param taxCase the tax case as the analysis derives it, such as {@code REVERSE_CHARGE}
     */
    record Filters(
            @Nullable String taxCase,
            @Nullable Payment payment,
            @Nullable CurrencyFilter currency) {

        static final Filters NONE = new Filters(null, null, null);

        // Fixed SQL with bound values; joined after other conditions, so it begins with its own space. One filter
        // can be left out, to count what its options would find.
        String condition(@Nullable Filter except) {
            var condition = new StringBuilder();
            if (taxCase != null && except != Filter.TAX_CASE) {
                condition.append(" and i.tax_case = :taxCase");
            }
            if (payment != null && except != Filter.PAYMENT) {
                condition.append(
                        payment == Payment.OPEN
                                ? " and " + PAYMENT + " not in ('PAID', 'COLLECTED')"
                                : " and " + PAYMENT + " = :payment");
            }
            if (currency != null && except != Filter.CURRENCY) {
                condition.append(" and ").append(currency == CurrencyFilter.EUR ? EURO : OTHER_CURRENCY);
            }
            return condition.toString();
        }

        JdbcClient.StatementSpec bind(JdbcClient.StatementSpec statement) {
            var bound = statement;
            if (taxCase != null) {
                bound = bound.param("taxCase", taxCase);
            }
            if (payment != null && payment != Payment.OPEN) {
                bound = bound.param("payment", payment.name());
            }
            return bound;
        }
    }

    /**
     * A part of the sender's name or of the invoice's number, in any case, as printed. Fixed SQL with a named
     * parameter, never built from the request's value.
     */
    private record Search(@Nullable String pattern) {

        static Search of(@Nullable String query) {
            return new Search(query == null || query.isBlank() ? null : SearchTerms.containing(query));
        }

        // Joined after other conditions: it begins with its own space.
        String condition() {
            return pattern == null
                    ? ""
                    : " and exists (select from invoice_fields s"
                            + " where s.tenant_id = :organization and s.invoice_id = i.id"
                            + " and s.field in ('sender.name', 'identity.invoiceNumber')"
                            + " and s.printed ilike :pattern escape '\\')";
        }

        JdbcClient.StatementSpec bind(JdbcClient.StatementSpec statement) {
            return pattern == null ? statement : statement.param("pattern", pattern);
        }
    }

    /** Where a page begins: after the invoice of this document in the order of the list. */
    record Cursor(Instant arrivedAt, UUID documentId) {}

    record InvoicePage(
            List<InvoiceSummary> invoices,

            @Schema(
                    types = {"string", "null"},
                    format = "date-time")
            @Nullable
            Instant nextArrivedAt,

            @Schema(
                    types = {"string", "null"},
                    format = "uuid")
            @Nullable
            UUID nextDocumentId) {}

    /**
     * An invoice as the list shows it.
     *
     * @param arrivedAt when its document arrived
     * @param kind the kind of document as call A names it, such as {@code RECHNUNG}
     * @param number the invoice's number as printed
     * @param invoiceDate its date, if it could be read as one
     * @param sender the sender's name as printed
     * @param gross the gross total, read or computed; negative for a credit or a correction
     * @param currency the currency as an ISO code, such as {@code EUR}; null where none was read
     * @param dueDate when it is due, or refunded where negative
     * @param discountDate until when a cash discount can be taken
     * @param paymentMethod how it is paid as call B chooses it, such as {@code CARD}
     * @param payment how the payment stands today in Germany
     * @param taxCase the tax case as a hint, such as {@code REVERSE_CHARGE}; null without call B's values
     * @param dueInDays days from today in Germany to the due date, negative once it passed; so the list says how near
     *     by the server's day, as it judges the payment
     * @param discountInDays days from today in Germany to the cash discount's last day
     */
    record InvoiceSummary(
            UUID id,
            UUID documentId,
            Instant arrivedAt,
            InvoiceStatus status,
            boolean checked,
            @Schema(types = {"string", "null"}) @Nullable String kind,
            @Schema(types = {"string", "null"}) @Nullable String number,

            @Schema(
                    types = {"string", "null"},
                    format = "date")
            @Nullable
            LocalDate invoiceDate,

            @Schema(types = {"string", "null"}) @Nullable String sender,
            @Schema(types = {"number", "null"}) @Nullable BigDecimal gross,
            @Schema(types = {"string", "null"}) @Nullable String currency,

            @Schema(
                    types = {"string", "null"},
                    format = "date")
            @Nullable
            LocalDate dueDate,

            @Schema(
                    types = {"string", "null"},
                    format = "date")
            @Nullable
            LocalDate discountDate,

            @Schema(types = {"string", "null"}) @Nullable String paymentMethod,
            Payment payment,
            @Schema(types = {"string", "null"}) @Nullable String taxCase,
            @Schema(types = {"integer", "null"}) @Nullable Integer dueInDays,
            @Schema(types = {"integer", "null"}) @Nullable Integer discountInDays) {}

    /**
     * @param all the invoices whose document is not in the trash
     * @param actionNeeded those of them that need a person's action
     * @param taxCases in the view shown, how many each tax case would find; one no invoice has is left out
     * @param payments in the view shown, how many each payment filter would find
     * @param currencies in the view shown, how many are in euro and how many in another currency
     * @param sums what the invoices found come to, gross, one sum per currency, euro first
     */
    record InvoiceCounts(
            long all,
            long actionNeeded,
            Map<String, Long> taxCases,
            Map<String, Long> payments,
            Map<String, Long> currencies,
            List<Sum> sums) {}

    /**
     * What invoices come to in one currency.
     *
     * @param currency its ISO code; null for amounts whose currency could not be read
     */
    record Sum(@Schema(types = {"string", "null"}) @Nullable String currency, BigDecimal amount) {}

    private static Map<String, String> valuesByField(List<InvoiceValue> values) {
        var byField = new java.util.HashMap<String, String>();
        values.stream()
                .filter(value -> value.value() != null)
                .forEach(value -> byField.put(value.field(), value.value()));
        return byField;
    }

    /**
     * An invoice with every value the analysis read.
     *
     * @param fileName the name its document was uploaded with
     * @param arrivedAt when its document arrived
     * @param averageConfidence the average of the model's confidence over the values, in percent
     * @param averageThreshold the organization's threshold for that average when the invoice was judged
     * @param minimumThreshold the organization's threshold for a single value when the invoice was judged
     * @param service when the service was provided, as the rules found it; null if the document does not say
     * @param values the values read, by field; a field that is not among them is not printed on the document
     * @param computed the values a rule computed where the document leaves them out (ADR 0050)
     * @param taxCase what the invoice says about its tax, as a hint; null without call B's values
     * @param changes each field's latest change by a person, if any (ADR 0045)
     * @param checked who checked it and when; null while it is not checked (ADR 0046)
     * @param continued who continued it last despite its doubts, and which they confirmed; null if no one did (ADR
     *     0061)
     * @param openDoubts the reading's doubts that make it need action and that no continuation confirmed: what
     *     continuing it now confirms; empty when it is checked or none is open (ADR 0061). Only doubts that stop the
     *     invoice (ADR 0062)
     * @param missing the fields of the values the law requires that the document does not show, each with the stopping
     *     doubt {@code REQUIRED_MISSING} (ADR 0062): where a value belongs that is not among the values
     * @param enteredByHand whether a person entered it, as the analysis could not read its document (ADR 0049)
     * @param accountAssignment where the assignment of its positions' accounts stands (ADR 0053)
     * @param accounts the account of each position that has one for what it says now, by place
     */
    record InvoiceDetail(
            UUID id,
            UUID documentId,
            String fileName,
            Instant arrivedAt,
            InvoiceStatus status,
            int averageConfidence,
            int averageThreshold,
            int minimumThreshold,
            @Schema(types = {"object", "null"}) @Nullable Service service,
            List<InvoiceValue> values,
            List<ComputedValue> computed,
            @Schema(types = {"object", "null"}) @Nullable TaxCaseHint taxCase,
            List<ValueChange> changes,
            @Schema(types = {"object", "null"}) @Nullable Check checked,
            @Schema(types = {"object", "null"}) @Nullable Continuation continued,
            List<Invoices.FieldDoubt> openDoubts,
            List<String> missing,
            boolean enteredByHand,
            AccountAssignment.State accountAssignment,
            List<PositionAccounts.PositionAccount> accounts) {}

    /**
     * A value a rule computed from others (ADR 0050), such as the tax in a gross amount; it has no confidence.
     *
     * @param value in rechnum's notation
     * @param rule which rule, such as {@code TAX_IN_GROSS}
     * @param from the fields it comes from, whose places are its own on the document
     * @param doubts why it is doubtful, as the checks of the amounts found; empty if it is not
     * @param stops those of its doubts that stop the invoice (ADR 0062); the others are information
     */
    record ComputedValue(
            String field, String value, String rule, List<String> from, List<String> doubts, List<String> stops) {}

    /**
     * What the invoice says about its tax, as a hint (ADR 0050): not changed by hand, and no action asked for.
     *
     * @param taxCase such as {@code REGULAR}, {@code REVERSE_CHARGE} or {@code UNCLEAR}
     * @param reasons why, each with the field it rests on
     */
    record TaxCaseHint(String taxCase, List<TaxReason> reasons) {}

    /**
     * @param reason such as {@code NOTE} or {@code SENDER_IN_THE_EU}
     * @param field the value it rests on, as {@code taxNotes.reverseCharge}
     * @param note for a note, which one
     * @param country for where the sender is, the country's code
     */
    record TaxReason(
            String reason,
            String field,
            @Schema(types = {"string", "null"}) @Nullable String note,
            @Schema(types = {"string", "null"}) @Nullable String country) {}

    private @Nullable TaxCaseHint taxCase(@Nullable String taxCase, @Nullable String reasons) {
        if (taxCase == null || reasons == null) {
            return null;
        }
        return new TaxCaseHint(
                taxCase,
                json.readTree(reasons)
                        .valueStream()
                        .map(reason -> new TaxReason(
                                reason.get("reason").asString(),
                                reason.get("field").asString(),
                                reason.path("note").isString()
                                        ? reason.get("note").asString()
                                        : null,
                                reason.path("country").isString()
                                        ? reason.get("country").asString()
                                        : null))
                        .toList());
    }

    /** A person's check of the invoice (ADR 0046): while it stands, the invoice is read-only. */
    record Check(ChangedBy by, Instant at) {}

    /**
     * A person's continuation of the invoice despite its doubts (ADR 0061): while each doubt it has is among those
     * confirmed, it counts as having none. The doubts stay on its values.
     *
     * @param note the person's own words; null for none
     * @param doubts the doubts confirmed, each with its value's field
     */
    record Continuation(
            ChangedBy by,
            Instant at,
            @Schema(types = {"string", "null"}) @Nullable String note,
            List<Invoices.FieldDoubt> doubts) {}

    /**
     * A field's latest change by a person (ADR 0045). The field may since be gone from the values, when the person said
     * it is not on the document.
     *
     * @param reason why; null without a reason
     * @param reasonText the person's own words, for the reason {@code OTHER}
     * @param enteredByHand whether the person entered the value for an invoice the analysis could not read (ADR 0049),
     *     rather than changed a value it read
     */
    record ValueChange(
            String field,
            ChangedBy changedBy,
            Instant changedAt,
            @Schema(types = {"string", "null"}) @Nullable ChangeReason reason,
            @Schema(types = {"string", "null"}) @Nullable String reasonText,
            boolean enteredByHand) {}

    /** Who changed a value, as far as it is shown: all null for an account that no longer exists. */
    record ChangedBy(
            @Schema(types = {"string", "null"}) @Nullable String firstName,
            @Schema(types = {"string", "null"}) @Nullable String lastName,
            @Schema(types = {"string", "null"}) @Nullable String email) {}

    /**
     * When the service was provided (§ 14 Abs. 4 Nr. 6 UStG): one day, or a period.
     *
     * @param rule which rule found it: {@code DELIVERY_DATE}, {@code PERIOD} or {@code NOTE_SAYS_INVOICE_DATE}
     */
    record Service(
            @Schema(
                    types = {"string", "null"},
                    format = "date")
            @Nullable
            LocalDate date,

            @Schema(
                    types = {"string", "null"},
                    format = "date")
            @Nullable
            LocalDate from,

            @Schema(
                    types = {"string", "null"},
                    format = "date")
            @Nullable
            LocalDate to,

            String rule) {}

    /**
     * A value of the invoice as the analysis read it.
     *
     * @param field named as call A names it, with its group, such as {@code identity.invoiceNumber}
     * @param printed the text as printed; null for what is no printed value, such as the kind of document
     * @param value in rechnum's notation, such as a date as {@code 2026-11-16}; null if the printed text cannot be read
     *     as what it should be
     * @param confidence the model's own, in percent
     * @param doubts why the value is to be checked; empty if it is not
     * @param stops those of its doubts that stop the invoice (ADR 0062); the others are information
     * @param place where it stands on the document; null unless it was found there
     */
    record InvoiceValue(
            String field,
            @Schema(types = {"string", "null"}) @Nullable String printed,
            @Schema(types = {"string", "null"}) @Nullable String value,
            int confidence,
            List<String> doubts,
            List<String> stops,
            @Schema(types = {"object", "null"}) @Nullable Place place) {}

    /**
     * @param page from 1
     * @param x the box's left edge as a fraction of the page's width, from the left
     * @param y its top edge as a fraction of the page's height, from the top
     */
    record Place(int page, double x, double y, double width, double height) {}
}
