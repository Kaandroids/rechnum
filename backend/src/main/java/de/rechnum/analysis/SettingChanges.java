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
     * Records the fields whose values differ, in the order given; none differing records nothing.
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
            if (!Objects.equals(before.get(field), after.get(field))) {
                fields.add(field);
            }
        }
        if (fields.isEmpty()) {
            return;
        }
        var organizationId = member.organizationId();
        for (var field : fields) {
            jdbc.sql("""
                            insert into organization_setting_changes
                                (tenant_id, action, site_id, field, before, after, changed_by)
                            values (?, ?, ?, ?, ?, ?, ?)""")
                    .params(organizationId, action, siteId, field, before.get(field), after.get(field), userId)
                    .update();
        }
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
}
