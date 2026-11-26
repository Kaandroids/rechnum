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
        var fields = new ArrayList<String>();
        var names = new LinkedHashSet<String>(before.keySet());
        names.addAll(after.keySet());
        for (var field : names) {
            var was = blank(before.get(field));
            var is = blank(after.get(field));
            if (!Objects.equals(was, is)) {
                insert(action, siteId, field, was, is, userId);
                fields.add(field);
            }
        }
        if (!fields.isEmpty()) {
            audit(action, siteId, fields, userId);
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
        if (previous != null) {
            insert(action, previous, "headOffice", "true", null, userId);
        }
        insert(action, next, "headOffice", null, "true", userId);
        audit(action, next, List.of("headOffice"), userId);
    }

    private void insert(
            String action,
            @Nullable UUID siteId,
            String field,
            @Nullable String before,
            @Nullable String after,
            UUID userId) {
        jdbc.sql("""
                        insert into organization_setting_changes
                            (tenant_id, action, site_id, field, before, after, changed_by)
                        values (?, ?, ?, ?, ?, ?, ?)""")
                .params(member.organizationId(), action, siteId, field, before, after, userId)
                .update();
    }

    private void audit(String action, @Nullable UUID siteId, List<String> fields, UUID userId) {
        var organizationId = member.organizationId();
        events.publishEvent(new AuditEvent(
                organizationId,
                userId,
                member.role(),
                action,
                new AuditEvent.Target(
                        siteId == null ? "organization" : "site", siteId == null ? organizationId : siteId),
                null,
                Map.of("fields", List.copyOf(fields))));
    }

    private static @Nullable String blank(@Nullable String value) {
        return value == null || value.isBlank() ? null : value;
    }
}
