package de.rechnum.document;

import de.rechnum.identity.Accounts;
import de.rechnum.organization.CurrentMember;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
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
            row.getObject("discarded_by", UUID.class));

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
                   discarded_by
            from documents
            where tenant_id = :organization""";

    /** Newest first; a page ends after {@code size} documents and names where the next one begins. */
    @Transactional(readOnly = true)
    DocumentPage page(DocumentView view, @Nullable Cursor before, int size) {
        var select = SELECT + " and " + view.condition;
        // Two shapes, so the one with a cursor seeks in the index instead of reading every newer row.
        var query = before == null
                ? jdbc.sql(select + " order by uploaded_at desc, id desc limit :limit")
                : jdbc.sql(select + " and (uploaded_at, id) < (:beforeAt, :beforeId)"
                                + " order by uploaded_at desc, id desc limit :limit")
                        .param("beforeAt", before.uploadedAt().atOffset(ZoneOffset.UTC))
                        .param("beforeId", before.id());
        var found = query.param("organization", member.organizationId())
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
                            row.discardedAt() == null ? null : person(row.discardedBy(), profiles, members));
                })
                .toList();
    }

    /** How many documents each view holds, for its tab. */
    @Transactional(readOnly = true)
    DocumentCounts counts() {
        return jdbc.sql("""
                        select count(*) filter (where %s) as inbox,
                               count(*) filter (where %s) as attention,
                               count(*) filter (where %s) as trash
                        from documents
                        where tenant_id = :organization""".formatted(
                        DocumentView.INBOX.condition, DocumentView.ATTENTION.condition, DocumentView.TRASH.condition))
                .param("organization", member.organizationId())
                .query((row, number) ->
                        new DocumentCounts(row.getLong("inbox"), row.getLong("attention"), row.getLong("trash")))
                .single();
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
            @Nullable UUID discardedBy) {}

    /** Where a page begins: after this document in the order of the list. */
    record Cursor(Instant uploadedAt, UUID id) {}

    /**
     * @param nextUploadedAt with {@code nextId}, pass as {@code beforeUploadedAt} and {@code beforeId} for the next
     *     page; none after the last
     */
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

            @Schema(types = {"object", "null"}) @Nullable DocumentPerson discardedBy) {}

    /** Who uploaded or discarded a document; all empty once their account is deleted. */
    record DocumentPerson(
            @Schema(types = {"string", "null"}) @Nullable String firstName,
            @Schema(types = {"string", "null"}) @Nullable String lastName,
            @Schema(types = {"string", "null"}) @Nullable String email) {}

    record DocumentCounts(long inbox, long attention, long trash) {}
}
