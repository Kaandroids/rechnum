package de.rechnum.document;

import de.rechnum.identity.Accounts;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Reads the current organization's documents; row-level security keeps the others' out (ADR 0020). */
@Service
class DocumentListing {

    private final JdbcClient jdbc;
    private final Accounts accounts;

    DocumentListing(JdbcClient jdbc, Accounts accounts) {
        this.jdbc = jdbc;
        this.accounts = accounts;
    }

    /** Newest first; a page ends after {@code size} documents and names where the next one begins. */
    @Transactional(readOnly = true)
    DocumentPage page(DocumentView view, @Nullable Cursor before, int size) {
        var where = switch (view) {
            case INBOX -> "discarded_at is null";
            case ATTENTION -> "discarded_at is null and state = 'NEEDS_ATTENTION'";
            case TRASH -> "discarded_at is not null";
        };
        var found = jdbc.sql("""
                        select id, file_name, size_bytes, uploaded_by, uploaded_at, state, duplicate_of, discarded_at
                        from documents
                        where %s and (cast(:beforeAt as timestamptz) is null
                                      or (uploaded_at, id) < (cast(:beforeAt as timestamptz), :beforeId))
                        order by uploaded_at desc, id desc
                        limit :limit""".formatted(where))
                .param("beforeAt", before == null ? null : before.uploadedAt().atOffset(java.time.ZoneOffset.UTC))
                .param("beforeId", before == null ? null : before.id())
                .param("limit", size + 1)
                .query((row, number) -> new Row(
                        row.getObject("id", UUID.class),
                        row.getString("file_name"),
                        row.getLong("size_bytes"),
                        row.getObject("uploaded_by", UUID.class),
                        row.getObject("uploaded_at", OffsetDateTime.class).toInstant(),
                        DocumentState.valueOf(row.getString("state")),
                        row.getObject("duplicate_of", UUID.class),
                        instant(row.getObject("discarded_at", OffsetDateTime.class))))
                .list();
        var rows = found.subList(0, Math.min(size, found.size()));
        var profiles = accounts.profilesOf(rows.stream()
                .map(Row::uploadedBy)
                .filter(Objects::nonNull)
                .distinct()
                .toList());
        var documents = rows.stream()
                .map(row -> {
                    var profile = row.uploadedBy() == null ? null : profiles.get(row.uploadedBy());
                    return new DocumentSummary(
                            row.id(),
                            row.fileName(),
                            row.size(),
                            profile == null
                                    ? null
                                    : new Uploader(
                                            profile.email(),
                                            profile.name().firstName(),
                                            profile.name().lastName()),
                            row.uploadedAt(),
                            row.state(),
                            row.duplicateOf(),
                            row.discardedAt());
                })
                .toList();
        var last = rows.isEmpty() ? null : rows.getLast();
        return new DocumentPage(
                documents, found.size() > size && last != null ? new Cursor(last.uploadedAt(), last.id()) : null);
    }

    /** How many documents each view holds, for its tab. */
    @Transactional(readOnly = true)
    DocumentCounts counts() {
        return jdbc.sql("""
                        select count(*) filter (where discarded_at is null) as inbox,
                               count(*) filter (where discarded_at is null and state = 'NEEDS_ATTENTION') as attention,
                               count(*) filter (where discarded_at is not null) as trash
                        from documents""")
                .query((row, number) ->
                        new DocumentCounts(row.getLong("inbox"), row.getLong("attention"), row.getLong("trash")))
                .single();
    }

    private static @Nullable Instant instant(@Nullable OffsetDateTime time) {
        return time == null ? null : time.toInstant();
    }

    private record Row(
            UUID id,
            String fileName,
            long size,
            @Nullable UUID uploadedBy,
            Instant uploadedAt,
            DocumentState state,
            @Nullable UUID duplicateOf,
            @Nullable Instant discardedAt) {}

    /** Where a page begins: after this document in the order of the list. */
    record Cursor(Instant uploadedAt, UUID id) {}

    record DocumentPage(
            List<DocumentSummary> documents,

            @Schema(description = "Pass as before… for the next page; none after the last") @Nullable
            Cursor next) {}

    /**
     * A document as the inbox lists it.
     *
     * @param uploadedBy who uploaded it; none once their account is deleted
     * @param duplicateOf the document this one is an exact copy of, while that is in doubt
     * @param discardedAt when it was put in the trash
     */
    record DocumentSummary(
            UUID id,
            String fileName,
            long size,
            @Nullable Uploader uploadedBy,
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
            Instant discardedAt) {}

    /** As members are shown: by name, or by email address without one. */
    record Uploader(
            String email,
            @Schema(types = {"string", "null"}) @Nullable String firstName,
            @Schema(types = {"string", "null"}) @Nullable String lastName) {}

    record DocumentCounts(long inbox, long attention, long trash) {}
}
