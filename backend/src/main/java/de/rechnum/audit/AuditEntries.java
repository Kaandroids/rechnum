package de.rechnum.audit;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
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

    private static final TypeReference<Map<String, Object>> VALUES = new TypeReference<>() {};

    private final JdbcClient jdbc;
    private final JsonMapper jsonMapper;

    AuditEntries(JdbcClient jdbc, JsonMapper jsonMapper) {
        this.jdbc = jdbc;
        this.jsonMapper = jsonMapper;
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
        if (filter.area() != null) {
            // The area is the part of the action before the dot, such as "member" in "member.removed".
            sql.append(" and split_part(action, '.', 1) = :area");
            params.put("area", filter.area());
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

    /** Which entries to read; each part left out reads all. {@code until} is exclusive. */
    public record Filter(
            @Nullable String area,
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
