package de.rechnum.document;

import de.rechnum.SearchTerms;
import de.rechnum.identity.Accounts;
import de.rechnum.organization.CurrentMember;
import io.swagger.v3.oas.annotations.media.Schema;
import java.text.Collator;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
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

/**
 * Reads the current organization's documents. Each query names the organization, and row-level security keeps the
 * others' out as well (ADR 0020).
 */
@Service
class DocumentListing {

    private static final RowMapper<Row> ROW = (row, number) -> new Row(
            row.getObject("id", UUID.class),
            row.getString("file_name"),
            row.getLong("size_bytes"),
            row.getString("sha256"),
            row.getObject("uploaded_by", UUID.class),
            row.getObject("uploaded_at", OffsetDateTime.class).toInstant(),
            DocumentState.valueOf(row.getString("state")),
            row.getObject("duplicate_of", UUID.class),
            instant(row.getObject("discarded_at", OffsetDateTime.class)),
            row.getObject("discarded_by", UUID.class),
            reason(row.getString("action_reason")),
            row.getBoolean("invoice_checked"));

    // Names in German order: Ä with A, Ö with O, not after Z.
    private static final Collator GERMAN = Collator.getInstance(Locale.GERMAN);

    private final JdbcClient jdbc;
    private final Accounts accounts;
    private final CurrentMember member;

    DocumentListing(JdbcClient jdbc, Accounts accounts, CurrentMember member) {
        this.jdbc = jdbc;
        this.accounts = accounts;
        this.member = member;
    }

    private static final String SELECT = """
            select id, file_name, size_bytes, sha256, uploaded_by, uploaded_at, state, duplicate_of, discarded_at,
                   discarded_by, action_reason,
                   -- From the view the invoice module publishes (ADR 0046).
                   coalesce((select s.checked from invoice_standing s
                             where s.tenant_id = :organization and s.document_id = documents.id), false)
                       as invoice_checked
            from documents
            where tenant_id = :organization""";

    /**
     * Newest first, narrowed by the filter; a page ends after {@code size} documents and names where the next one
     * begins.
     */
    @Transactional(readOnly = true)
    DocumentPage page(DocumentView view, Filter filter, @Nullable Cursor before, int size) {
        var select = SELECT + " and " + view.condition + filter.condition();
        // Two shapes, so the one with a cursor seeks in the index instead of reading every newer row.
        var query = before == null
                ? jdbc.sql(select + " order by uploaded_at desc, id desc limit :limit")
                : jdbc.sql(select + " and (uploaded_at, id) < (:beforeAt, :beforeId)"
                                + " order by uploaded_at desc, id desc limit :limit")
                        .param("beforeAt", before.uploadedAt().atOffset(ZoneOffset.UTC))
                        .param("beforeId", before.id());
        var found = filter.bind(query)
                .param("organization", member.organizationId())
                .param("limit", size + 1)
                .query(ROW)
                .list();
        var rows = found.subList(0, Math.min(size, found.size()));
        var next = found.size() > size ? rows.getLast() : null;
        return new DocumentPage(
                summaries(rows), next == null ? null : next.uploadedAt(), next == null ? null : next.id());
    }

    /** One document, in whichever view it is, such as the original a copy was found to be. */
    @Transactional(readOnly = true)
    DocumentSummary one(UUID id) {
        var row = jdbc.sql(SELECT + " and id = :id")
                .param("organization", member.organizationId())
                .param("id", id)
                .query(ROW)
                .optional()
                .orElseThrow(DocumentNotFoundException::new);
        return summaries(List.of(row)).getFirst();
    }

    private List<DocumentSummary> summaries(List<Row> rows) {
        var people = rows.stream()
                .flatMap(row -> Stream.of(row.uploadedBy(), row.discardedBy()))
                .filter(Objects::nonNull)
                .distinct()
                .toList();
        var profiles = accounts.profilesOf(people);
        var members = member.membersAmong(people);
        return rows.stream()
                .map(row -> {
                    return new DocumentSummary(
                            row.id(),
                            row.fileName(),
                            row.size(),
                            row.sha256(),
                            person(row.uploadedBy(), profiles, members),
                            row.uploadedAt(),
                            row.state(),
                            row.duplicateOf(),
                            row.discardedAt(),
                            row.discardedAt() == null ? null : person(row.discardedBy(), profiles, members),
                            row.actionReason(),
                            row.invoiceChecked());
                })
                .toList();
    }

    /**
     * How many documents each view holds, for its tab; with a filter, how many of them match it, so a search shows
     * where else it found something.
     */
    @Transactional(readOnly = true)
    DocumentCounts counts(Filter filter) {
        var query = jdbc.sql("""
                        select count(*) filter (where %s) as inbox,
                               count(*) filter (where %s) as attention,
                               count(*) filter (where %s) as trash
                        from documents
                        where tenant_id = :organization""".formatted(
                        DocumentView.INBOX.condition, DocumentView.ATTENTION.condition, DocumentView.TRASH.condition)
                + filter.condition());
        return filter.bind(query)
                .param("organization", member.organizationId())
                .query((row, number) ->
                        new DocumentCounts(row.getLong("inbox"), row.getLong("attention"), row.getLong("trash")))
                .single();
    }

    /**
     * Who uploaded documents to the organization, to filter by: by name, as the documents show them. A deleted account
     * is not among them: its documents keep no uploader.
     */
    @Transactional(readOnly = true)
    List<DocumentUploader> uploaders() {
        var people = jdbc.sql("select distinct uploaded_by from documents"
                        + " where tenant_id = :organization and uploaded_by is not null")
                .param("organization", member.organizationId())
                .query(UUID.class)
                .list();
        var profiles = accounts.profilesOf(people);
        var members = member.membersAmong(people);
        return people.stream()
                .map(userId -> {
                    var person = person(userId, profiles, members);
                    return new DocumentUploader(userId, person.firstName(), person.lastName(), person.email());
                })
                // A former member without a name shows as nothing: no option anyone could tell apart.
                .filter(uploader -> !uploader.sortKey().isEmpty())
                .sorted(Comparator.comparing(DocumentUploader::sortKey, GERMAN).thenComparing(DocumentUploader::userId))
                .toList();
    }

    /**
     * Shown by name. The email address only for a current member without a name, as the members list shows them: a
     * member who has left is not to be reached through the organization's documents for the years they are kept (GDPR
     * Art. 5(1)(c)). A deleted account shows nothing.
     */
    private static DocumentPerson person(
            @Nullable UUID userId, Map<UUID, Accounts.Profile> profiles, Set<UUID> members) {
        var profile = userId == null ? null : profiles.get(userId);
        if (profile == null) {
            return new DocumentPerson(null, null, null);
        }
        var member = members.contains(userId);
        var name = profile.name();
        var named = name.firstName() != null || name.lastName() != null;
        return new DocumentPerson(name.firstName(), name.lastName(), !named && member ? profile.email() : null);
    }

    private static @Nullable DocumentActionReason reason(@Nullable String reason) {
        return reason == null ? null : DocumentActionReason.valueOf(reason);
    }

    private static @Nullable Instant instant(@Nullable OffsetDateTime time) {
        return time == null ? null : time.toInstant();
    }

    private record Row(
            UUID id,
            String fileName,
            long size,
            String sha256,
            @Nullable UUID uploadedBy,
            Instant uploadedAt,
            DocumentState state,
            @Nullable UUID duplicateOf,
            @Nullable Instant discardedAt,
            @Nullable UUID discardedBy,
            @Nullable DocumentActionReason actionReason,
            boolean invoiceChecked) {}

    /** Where a page begins: after this document in the order of the list. */
    record Cursor(Instant uploadedAt, UUID id) {}

    /**
     * What the list and the counts are narrowed to (#317); all empty: every document of a view.
     *
     * @param query a part of the file name, in any case, as typed
     * @param uploadedBy who uploaded it
     * @param uploadedSince uploaded at or after
     */
    record Filter(
            @Nullable String query,
            @Nullable UUID uploadedBy,
            @Nullable Instant uploadedSince) {

        static final Filter NONE = new Filter(null, null, null);

        Filter {
            query = query == null || query.isBlank() ? null : query;
        }

        /** Each condition with its parameter, so the SQL and the values cannot fall out of step. */
        private List<Part> parts() {
            var parts = new java.util.ArrayList<Part>();
            if (query != null) {
                parts.add(new Part(
                        " and file_name ilike :namePart escape '\\'", "namePart", SearchTerms.containing(query)));
            }
            if (uploadedBy != null) {
                parts.add(new Part(" and uploaded_by = :uploadedBy", "uploadedBy", uploadedBy));
            }
            if (uploadedSince != null) {
                parts.add(new Part(
                        " and uploaded_at >= :uploadedSince", "uploadedSince", uploadedSince.atOffset(ZoneOffset.UTC)));
            }
            return parts;
        }

        // Fixed SQL with named parameters, never built from the request's values.
        String condition() {
            return parts().stream().map(Part::sql).reduce("", String::concat);
        }

        JdbcClient.StatementSpec bind(JdbcClient.StatementSpec statement) {
            for (var part : parts()) {
                statement = statement.param(part.name(), part.value());
            }
            return statement;
        }

        private record Part(String sql, String name, Object value) {}
    }

    record DocumentPage(
            List<DocumentSummary> documents,

            @Schema(
                    types = {"string", "null"},
                    format = "date-time")
            @Nullable
            Instant nextUploadedAt,

            @Schema(
                    types = {"string", "null"},
                    format = "uuid")
            @Nullable
            UUID nextId) {}

    /**
     * A document as the inbox lists it.
     *
     * @param sha256 the SHA-256 hash of the file, in lowercase hex: the checksum the audit log keeps of it
     * @param duplicateOf the document this one was found to be an exact copy of; in doubt while the state is
     *     {@code NEEDS_ATTENTION}, and kept as the record once a person keeps it as a document of its own
     * @param discardedAt when it was put in the trash
     * @param discardedBy who put it there, while it is; all empty once their account is deleted
     * @param actionReason why the analysis stopped it and a person has to act on it (ADR 0043); null if nothing does
     * @param invoiceChecked whether its invoice is checked: then it can neither be put in the trash nor deleted (ADR
     *     0046)
     */
    record DocumentSummary(
            UUID id,
            String fileName,
            long size,
            String sha256,
            DocumentPerson uploadedBy,
            Instant uploadedAt,
            DocumentState state,

            @Schema(
                    types = {"string", "null"},
                    format = "uuid")
            @Nullable
            UUID duplicateOf,

            @Schema(
                    types = {"string", "null"},
                    format = "date-time")
            @Nullable
            Instant discardedAt,

            @Schema(types = {"object", "null"}) @Nullable DocumentPerson discardedBy,

            @Schema(types = {"string", "null"}) @Nullable DocumentActionReason actionReason,
            boolean invoiceChecked) {}

    /** Who uploaded or discarded a document; all empty once their account is deleted. */
    record DocumentPerson(
            @Schema(types = {"string", "null"}) @Nullable String firstName,
            @Schema(types = {"string", "null"}) @Nullable String lastName,
            @Schema(types = {"string", "null"}) @Nullable String email) {}

    record DocumentCounts(long inbox, long attention, long trash) {}

    /** Someone who uploaded documents to the organization, as the documents name them. */
    record DocumentUploader(
            UUID userId,
            @Schema(types = {"string", "null"}) @Nullable String firstName,
            @Schema(types = {"string", "null"}) @Nullable String lastName,
            @Schema(types = {"string", "null"}) @Nullable String email) {

        // As shown: by name, those known only by their email address after them; empty when neither.
        private String sortKey() {
            var name = Stream.of(firstName, lastName).filter(Objects::nonNull).reduce((a, b) -> a + " " + b);
            return name.map(each -> "0 " + each)
                    .or(() -> java.util.Optional.ofNullable(email).map(each -> "1 " + each))
                    .orElse("");
        }
    }
}
