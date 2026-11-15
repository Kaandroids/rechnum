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
                        rs.getObject("id", UUID.class),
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
                        rs.getString("prev_hash"),
                        rs.getString("hash")))
                .list();
    }

    private @Nullable Map<String, Object> values(@Nullable String json) {
        return json == null ? null : jsonMapper.readValue(json, VALUES);
    }

    /** Which entries to read; each part left out reads all. {@code until} is exclusive. */
    public record Filter(
            @Nullable String area,
            @Nullable UUID actorId,
            @Nullable Instant from,
            @Nullable Instant until) {

        public static final Filter ALL = new Filter(null, null, null, null);
    }

    /**
     * An entry with the copies of who acted and of the member it is about, as they were then (ADR 0017, ADR 0024):
     * their accounts may be gone since. Entries written before the copy of the member was kept have none.
     *
     * @param position the entry's place in the organization's chain
     */
    public record Entry(
            long position,
            UUID id,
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
            String previousHash,
            String hash) {}
}
