package de.rechnum.analysis;

import de.rechnum.audit.AuditEvent;
import de.rechnum.organization.CurrentMember;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * A change of the tax ids or the sites, recorded as ADR 0051 says: the audit entry names who changed which fields, the
 * change log what they said before and after. Their values can be a sole trader's home address or own tax number, which
 * the audit log, never to be changed, may not keep (GDPR Art. 17).
 */
@Component
class SettingChanges {

    private final JdbcClient jdbc;
    private final CurrentMember member;
    private final ApplicationEventPublisher events;

    SettingChanges(JdbcClient jdbc, CurrentMember member, ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.member = member;
        this.events = events;
    }

    /**
     * Records the fields whose values differ, in the order given; none differing records nothing. A blank value is
     * none, so an empty part of an address added is no change.
     *
     * @param siteId the site changed; null for the tax ids
     * @param before the values before, empty for something added
     * @param after the values after, empty for something removed
     */
    void record(
            String action,
            @Nullable UUID siteId,
            Map<String, @Nullable String> before,
            Map<String, @Nullable String> after,
            UUID userId) {
        record(action, siteId, null, before, after, by(userId));
    }

    /** As {@link #record(String, UUID, Map, Map, UUID)}, by someone acting in an organization given, not selected. */
    void record(
            String action,
            @Nullable UUID siteId,
            Map<String, @Nullable String> before,
            Map<String, @Nullable String> after,
            By by) {
        record(action, siteId, null, before, after, by);
    }

    /** The member a request acts as, in the organization selected in its access token. */
    By by(UUID userId) {
        return new By(member.organizationId(), member.role(), userId);
    }

    /**
     * Records a change of one of the organization's copies of a chart (#456, #457), by that copy: the change log and
     * the audit entry name it, so a change of an account says in which copy.
     */
    void recordForCopy(
            String action,
            UUID copyId,
            Map<String, @Nullable String> before,
            Map<String, @Nullable String> after,
            UUID userId) {
        record(action, null, copyId, before, after, by(userId));
    }

    private void record(
            String action,
            @Nullable UUID siteId,
            @Nullable UUID copyId,
            Map<String, @Nullable String> before,
            Map<String, @Nullable String> after,
            By by) {
        var fields = new ArrayList<String>();
        var names = new LinkedHashSet<String>(before.keySet());
        names.addAll(after.keySet());
        for (var field : names) {
            var was = blank(before.get(field));
            var is = blank(after.get(field));
            if (!Objects.equals(was, is)) {
                insert(action, siteId, copyId, field, was, is, by);
                fields.add(field);
            }
        }
        if (!fields.isEmpty()) {
            audit(action, siteId, copyId, fields, by);
        }
    }

    /**
     * Records that the head office moved: both sites in the change log, so it says which was the head office before,
     * and one audit entry for the site that is it now.
     *
     * @param previous the head office before; null when it was removed and its removal is recorded already
     */
    void recordHeadOffice(@Nullable UUID previous, UUID next, UUID userId) {
        var action = "organization.head_office_changed";
        var by = by(userId);
        if (previous != null) {
            insert(action, previous, null, "headOffice", "true", null, by);
        }
        insert(action, next, null, "headOffice", null, "true", by);
        audit(action, next, null, List.of("headOffice"), by);
    }

    private void insert(
            String action,
            @Nullable UUID siteId,
            @Nullable UUID copyId,
            String field,
            @Nullable String before,
            @Nullable String after,
            By by) {
        jdbc.sql("""
                        insert into organization_setting_changes
                            (tenant_id, action, site_id, chart_copy_id, field, before, after, changed_by)
                        values (?, ?, ?, ?, ?, ?, ?, ?)""")
                .params(by.organizationId(), action, siteId, copyId, field, before, after, by.userId())
                .update();
    }

    private void audit(String action, @Nullable UUID siteId, @Nullable UUID copyId, List<String> fields, By by) {
        var organizationId = by.organizationId();
        var target = siteId != null
                ? new AuditEvent.Target("site", siteId)
                : copyId != null
                        ? new AuditEvent.Target("chart_copy", copyId)
                        : new AuditEvent.Target("organization", organizationId);
        events.publishEvent(new AuditEvent(
                organizationId, by.userId(), by.role(), action, target, null, Map.of("fields", List.copyOf(fields))));
    }

    /**
     * Who changes a setting, and in which organization: the member a request acts as, or the owner setting up a new
     * organization, which the access token does not name yet (ADR 0064).
     *
     * @param role as the audit log records it ({@code OWNER}, ...)
     */
    record By(UUID organizationId, String role, UUID userId) {}

    private static @Nullable String blank(@Nullable String value) {
        return value == null || value.isBlank() ? null : value;
    }
}
