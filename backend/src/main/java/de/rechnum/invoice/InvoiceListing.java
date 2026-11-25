package de.rechnum.invoice;

import de.rechnum.SearchTerms;
import de.rechnum.identity.Accounts;
import de.rechnum.organization.CurrentMember;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

/**
 * Reads the current organization's invoices. An invoice whose document is in the trash is not among them: it leaves
 * with its document and comes back with it (ADR 0039). Each query names the organization, and row-level security keeps
 * the others' out as well (ADR 0020).
 */
@Service
class InvoiceListing {

    // A page of invoices first, in the order of their documents' arrival, which the documents' index gives without
    // reading the others; then what each row shows, read from the values of call A.
    private static final String PAGE = """
            select p.id, p.document_id, p.status, p.checked, p.uploaded_at, v.kind, v.number, v.invoice_date, v.sender
            from (select i.id, i.document_id, i.status, i.checked_at is not null as checked, d.uploaded_at
                  from document_standing d
                  join invoices i on i.document_id = d.id and i.tenant_id = :organization
                  where d.tenant_id = :organization and d.discarded_at is null and %s%s%s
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
            row.getString("sender"));

    private final JdbcClient jdbc;
    private final CurrentMember member;
    private final Accounts accounts;
    private final JsonMapper json;

    InvoiceListing(JdbcClient jdbc, CurrentMember member, Accounts accounts, JsonMapper json) {
        this.jdbc = jdbc;
        this.member = member;
        this.accounts = accounts;
        this.json = json;
    }

    /**
     * In the order their documents arrived, newest first, as the inbox lists them; a page ends after {@code size}
     * invoices and names where the next one begins.
     */
    @Transactional(readOnly = true)
    InvoicePage page(InvoiceView view, @Nullable String query, @Nullable Cursor before, int size) {
        var search = Search.of(query);
        var statement = search.bind(jdbc.sql(PAGE.formatted(
                        view.condition,
                        search.condition(),
                        before == null ? "" : " and (d.uploaded_at, d.id) < (:beforeAt, :beforeDocumentId)")))
                .param("organization", member.organizationId())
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

    /** How many invoices each view holds; with a search, how many of them match it. */
    @Transactional(readOnly = true)
    InvoiceCounts counts(@Nullable String query) {
        var search = Search.of(query);
        return search.bind(jdbc.sql("""
                                select count(*) as all_invoices,
                                       count(*) filter (where %s) as action_needed
                                from document_standing d
                                join invoices i on i.document_id = d.id and i.tenant_id = :organization
                                where d.tenant_id = :organization and d.discarded_at is null%s""".formatted(InvoiceView.ACTION_NEEDED.condition, search.condition())))
                .param("organization", member.organizationId())
                .query((row, number) -> new InvoiceCounts(row.getLong("all_invoices"), row.getLong("action_needed")))
                .single();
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
                        Arrays.asList((String[]) row.getArray("doubts").getArray())))
                .list();
        // Read together with the values, in one transaction: the run that rewrites them commits both or neither.
        return jdbc.sql("""
                        select i.id, i.document_id, d.file_name, d.uploaded_at, i.status, i.average_confidence,
                               i.average_threshold, i.minimum_threshold, i.service_date, i.service_from,
                               i.service_to, i.service_rule, i.checked_at, i.checked_by, i.tax_case,
                               i.tax_case_reasons::text as tax_case_reasons,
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
                                row.getBoolean("entered_by_hand")),
                        row.getObject("checked_at", OffsetDateTime.class),
                        row.getObject("checked_by", UUID.class)))
                .optional()
                .map(found -> {
                    var detail = found.detail();
                    // Only for an invoice that is found: none is read for one gone or in the trash.
                    return new InvoiceDetail(
                            detail.id(),
                            detail.documentId(),
                            detail.fileName(),
                            detail.arrivedAt(),
                            detail.status(),
                            detail.averageConfidence(),
                            detail.averageThreshold(),
                            detail.minimumThreshold(),
                            detail.service(),
                            detail.values(),
                            detail.computed(),
                            detail.taxCase(),
                            changes(id),
                            // Both or neither, as the table's constraint keeps them.
                            found.checkedAt() == null || found.checkedBy() == null
                                    ? null
                                    : check(found.checkedBy(), found.checkedAt()),
                            detail.enteredByHand());
                })
                .orElseThrow(InvoiceNotFoundException::new);
    }

    private record Found(
            InvoiceDetail detail,
            @Nullable OffsetDateTime checkedAt,
            @Nullable UUID checkedBy) {}

    /** Who checked the invoice and when (ADR 0046), named as the changes name people. */
    private Check check(UUID userId, OffsetDateTime at) {
        var people = List.of(userId);
        return new Check(person(userId, accounts.profilesOf(people), member.membersAmong(people)), at.toInstant());
    }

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

            @Schema(types = {"string", "null"}) @Nullable String sender) {}

    /**
     * @param all the invoices whose document is not in the trash
     * @param actionNeeded those of them that need a person's action
     */
    record InvoiceCounts(long all, long actionNeeded) {}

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
     * @param enteredByHand whether a person entered it, as the analysis could not read its document (ADR 0049)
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
            boolean enteredByHand) {}

    /**
     * A value a rule computed from others (ADR 0050), such as the tax in a gross amount; it has no confidence.
     *
     * @param value in rechnum's notation
     * @param rule which rule, such as {@code TAX_IN_GROSS}
     * @param from the fields it comes from, whose places are its own on the document
     * @param doubts why it is doubtful, as the checks of the amounts found; empty if it is not
     */
    record ComputedValue(String field, String value, String rule, List<String> from, List<String> doubts) {}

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
     * @param place where it stands on the document; null unless it was found there
     */
    record InvoiceValue(
            String field,
            @Schema(types = {"string", "null"}) @Nullable String printed,
            @Schema(types = {"string", "null"}) @Nullable String value,
            int confidence,
            List<String> doubts,
            @Schema(types = {"object", "null"}) @Nullable Place place) {}

    /**
     * @param page from 1
     * @param x the box's left edge as a fraction of the page's width, from the left
     * @param y its top edge as a fraction of the page's height, from the top
     */
    record Place(int page, double x, double y, double width, double height) {}
}
