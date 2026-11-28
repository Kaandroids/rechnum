package de.rechnum.audit;

import de.rechnum.audit.AuditEvent.Target;
import java.io.ByteArrayOutputStream;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Semaphore;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * The entries of the organization the request acts in, as other modules read them (ADR 0024). Row-level security limits
 * every query to that organization.
 */
@Service
public class AuditEntries {

    // The fields the hash covers, in its order, then the hash's own inputs and result (V9, V11). The time and the
    // values are written as audit_log_hash reads them, so that each row can be checked again.
    private static final List<Column> EXPORTED = List.of(
            new Column("id"),
            new Column("tenant_id"),
            new Column("seq"),
            new Column("occurred_at", "to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')"),
            new Column("actor_user_id"),
            new Column("actor_email"),
            new Column("actor_role"),
            new Column("actor_org_id"),
            new Column("mandate_id"),
            new Column("action"),
            new Column("target_type"),
            new Column("target_id"),
            new Column("old_value", "old_value::text"),
            new Column("new_value", "new_value::text"),
            new Column("actor_first_name"),
            new Column("actor_last_name"),
            new Column("target_email"),
            new Column("target_first_name"),
            new Column("target_last_name"),
            new Column("prev_hash"),
            new Column("hash"));

    // Exports are built in memory; a larger one is exported period by period, and only a few are built at once on an
    // instance, whatever the rate limits let through (ADR 0028).
    static final int MAX_EXPORTED = 100_000;
    private static final int MAX_CONCURRENT_EXPORTS = 2;
    private static final Duration EXPORT_RETRY_AFTER = Duration.ofSeconds(10);

    private static final TypeReference<Map<String, Object>> VALUES = new TypeReference<>() {};

    private final JdbcClient jdbc;
    private final JsonMapper jsonMapper;
    private final ApplicationEventPublisher events;
    final Semaphore exports = new Semaphore(MAX_CONCURRENT_EXPORTS);

    AuditEntries(JdbcClient jdbc, JsonMapper jsonMapper, ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.jsonMapper = jsonMapper;
        this.events = events;
    }

    /**
     * Newest first, at most {@code size} entries before the given position, or from the newest without one. Paged by
     * position rather than by offset, so entries written meanwhile do not shift a page.
     */
    @Transactional(readOnly = true)
    public List<Entry> page(UUID organizationId, Filter filter, @Nullable Long before, int size) {
        var sql = new StringBuilder("select * from audit_log where tenant_id = :organization");
        var params = new HashMap<String, Object>();
        params.put("organization", organizationId);
        if (before != null) {
            sql.append(" and seq < :before");
            params.put("before", before);
        }
        where(filter, sql, params);
        sql.append(" order by seq desc limit :size");
        params.put("size", size);
        return jdbc.sql(sql.toString())
                .params(params)
                .query((rs, row) -> new Entry(
                        rs.getLong("seq"),
                        rs.getTimestamp("occurred_at").toInstant(),
                        rs.getObject("actor_user_id", UUID.class),
                        rs.getString("actor_email"),
                        rs.getString("actor_first_name"),
                        rs.getString("actor_last_name"),
                        rs.getString("actor_role"),
                        rs.getString("action"),
                        rs.getString("target_type"),
                        rs.getObject("target_id", UUID.class),
                        rs.getString("target_email"),
                        rs.getString("target_first_name"),
                        rs.getString("target_last_name"),
                        values(rs.getString("old_value")),
                        values(rs.getString("new_value")),
                        rs.getString("hash")))
                .list();
    }

    /**
     * The filtered entries as CSV, oldest first, with the full copies of who acted and whom it was about, deleted
     * accounts included, and every field the hash covers written as the hash reads it (ADR 0024, ADR 0028). Writes the
     * export's own entry in the same transaction, so an export that is returned is always recorded.
     *
     * @param actorId who exports
     * @param actorRole their role in the organization
     */
    @Transactional
    public Export export(UUID organizationId, Filter filter, UUID actorId, String actorRole) {
        // Refused at once rather than queued: a waiting export would hold its database connection.
        if (!exports.tryAcquire()) {
            throw new ExportBusyException(EXPORT_RETRY_AFTER);
        }
        try {
            return build(organizationId, filter, actorId, actorRole);
        } finally {
            exports.release();
        }
    }

    private Export build(UUID organizationId, Filter filter, UUID actorId, String actorRole) {
        // The head first, then the rows up to it: entries written meanwhile are not in the export.
        var head = jdbc.sql("select seq, hash from audit_log where tenant_id = ? order by seq desc limit 1")
                .param(organizationId)
                .query((rs, row) -> new Head(rs.getLong("seq"), rs.getString("hash")))
                .optional();
        var params = new HashMap<String, Object>();
        params.put("organization", organizationId);
        params.put("head", head.map(Head::position).orElse(0L));
        // One more than an export holds tells that it would hold too many, without counting them all first.
        params.put("limit", MAX_EXPORTED + 1);
        var sql = new StringBuilder("select "
                + String.join(", ", EXPORTED.stream().map(Column::select).toList())
                + " from audit_log where tenant_id = :organization and seq <= :head");
        where(filter, sql, params);
        sql.append(" order by seq limit :limit");
        var csv = new ByteArrayOutputStream();
        var writer = new PrintWriter(new OutputStreamWriter(csv, StandardCharsets.UTF_8));
        writer.print(String.join(",", EXPORTED.stream().map(Column::name).toList()) + "\r\n");
        var rows = new long[] {0};
        jdbc.sql(sql.toString()).params(params).query(rs -> {
            if (++rows[0] > MAX_EXPORTED) {
                throw new ExportTooLargeException(MAX_EXPORTED);
            }
            for (var column = 1; column <= EXPORTED.size(); column++) {
                if (column > 1) {
                    writer.print(',');
                }
                writer.print(Csv.cell(rs.getString(column)));
            }
            writer.print("\r\n");
        });
        writer.flush();
        var recorded = new LinkedHashMap<String, Object>();
        if (!filter.areas().isEmpty()) {
            // As the filter was given, comma-separated: an export of one area is recorded as before.
            recorded.put("area", String.join(",", filter.areas()));
        }
        if (filter.actorId() != null) {
            recorded.put("actor", filter.actorId());
        }
        if (filter.from() != null) {
            recorded.put("from", filter.from().toString());
        }
        if (filter.until() != null) {
            recorded.put("until", filter.until().toString());
        }
        recorded.put("entries", rows[0]);
        // Whatever the filter: which state of the log the export was taken from.
        head.ifPresent(found -> recorded.put("head", Map.of("position", found.position(), "hash", found.hash())));
        events.publishEvent(new AuditEvent(
                organizationId,
                actorId,
                actorRole,
                "audit_log.exported",
                new Target("organization", organizationId),
                null,
                recorded));
        return new Export(csv.toByteArray(), head.map(Head::position).orElse(null));
    }

    private record Head(long position, String hash) {}

    /** A column of the export; the select is the column itself unless the hash reads it in another form. */
    private record Column(String name, String expression) {

        Column(String name) {
            this(name, name);
        }

        String select() {
            return expression + " as " + name;
        }
    }

    private static void where(Filter filter, StringBuilder sql, Map<String, Object> params) {
        if (!filter.areas().isEmpty()) {
            // The area is the part of the action before the dot, such as "member" in "member.removed".
            sql.append(" and split_part(action, '.', 1) in (:areas)");
            params.put("areas", filter.areas());
        }
        if (filter.actorId() != null) {
            sql.append(" and actor_user_id = :actor");
            params.put("actor", filter.actorId());
        }
        if (filter.from() != null) {
            sql.append(" and occurred_at >= :from");
            params.put("from", Timestamp.from(filter.from()));
        }
        if (filter.until() != null) {
            sql.append(" and occurred_at < :until");
            params.put("until", Timestamp.from(filter.until()));
        }
    }

    /**
     * Recomputes the organization's chain (ADR 0027). The answers and the time of the check come from one statement, so
     * they see the same entries.
     */
    @Transactional(readOnly = true)
    public Check check(UUID organizationId) {
        return jdbc.sql("""
                        select statement_timestamp() as checked_at,
                               (select max(seq) from audit_log where tenant_id = :organization) as newest,
                               audit_log_first_broken_entry(:organization) as first_broken""")
                .param("organization", organizationId)
                .query((rs, row) -> new Check(
                        rs.getTimestamp("checked_at").toInstant(),
                        rs.getObject("newest", Long.class),
                        rs.getObject("first_broken", Long.class)))
                .single();
    }

    private @Nullable Map<String, Object> values(@Nullable String json) {
        return json == null ? null : jsonMapper.readValue(json, VALUES);
    }

    /**
     * The result of recomputing a chain.
     *
     * @param checkedAt when the database took the entries it checked
     * @param newest the position of the newest entry, null for an empty log
     * @param firstBroken the first position whose entry does not match its hash or its predecessor; null when every
     *     entry up to the newest does
     */
    public record Check(
            Instant checkedAt,
            @Nullable Long newest,
            @Nullable Long firstBroken) {}

    /**
     * An export as CSV.
     *
     * @param head the position of the log's newest entry when it was read, null for an empty log
     */
    public record Export(byte[] csv, @Nullable Long head) {}

    /**
     * Which entries to read; each part left out reads all. {@code until} is exclusive.
     *
     * @param areas the areas an entry may be in, any of them; empty for all
     */
    public record Filter(
            List<String> areas,
            @Nullable UUID actorId,
            @Nullable Instant from,
            @Nullable Instant until) {}

    /**
     * An entry with the copies of who acted and of the member it is about, as they were then (ADR 0017, ADR 0024):
     * their accounts may be gone since. Entries written before the copy of the member was kept have none.
     *
     * @param position the entry's place in the organization's chain
     */
    public record Entry(
            long position,
            Instant occurredAt,
            @Nullable UUID actorId,
            @Nullable String actorEmail,
            @Nullable String actorFirstName,
            @Nullable String actorLastName,
            @Nullable String actorRole,
            String action,
            @Nullable String targetType,
            @Nullable UUID targetId,
            @Nullable String targetEmail,
            @Nullable String targetFirstName,
            @Nullable String targetLastName,
            @Nullable Map<String, Object> oldValue,
            @Nullable Map<String, Object> newValue,
            String hash) {}
}
