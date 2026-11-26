package de.rechnum.analysis;

import de.rechnum.audit.AuditEvent;
import de.rechnum.identity.Accounts;
import de.rechnum.organization.CurrentMember;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * The thresholds an organization judges its invoices by (#386, ADR 0041), as its settings show and change them. A
 * change counts for invoices analysed afterwards: an invoice keeps the status it got with the thresholds of its
 * analysis, as each run records them.
 */
@Service
class ThresholdSettings {

    private final JdbcClient jdbc;
    private final CurrentMember member;
    private final Accounts accounts;
    private final ApplicationEventPublisher events;
    private final Clock clock;
    private final Assessment assessment;

    ThresholdSettings(
            JdbcClient jdbc,
            CurrentMember member,
            Accounts accounts,
            ApplicationEventPublisher events,
            Clock clock,
            Assessment assessment) {
        this.assessment = assessment;
        this.jdbc = jdbc;
        this.member = member;
        this.accounts = accounts;
        this.events = events;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    Thresholds read() {
        var organizationId = member.organizationId();
        // The values as the analysis judges by them: one place decides which hold.
        var inForce = assessment.thresholds(organizationId);
        var change = jdbc.sql("select changed_by, changed_at from analysis_thresholds where tenant_id = ?")
                .param(organizationId)
                .query((row, number) -> {
                    var at = row.getObject("changed_at", OffsetDateTime.class);
                    return new Change(row.getObject("changed_by", UUID.class), at == null ? null : at.toInstant());
                })
                .optional()
                .orElse(new Change(null, null));
        return new Thresholds(
                inForce.average(),
                inForce.minimum(),
                Assessment.Thresholds.DEFAULT.average(),
                Assessment.Thresholds.DEFAULT.minimum(),
                person(change.by()),
                change.at());
    }

    /**
     * Sets the organization's thresholds; the same as they stand is no change and writes nothing.
     *
     * @throws ResponseStatusException 400 if the minimum is above the average
     */
    @Transactional
    Thresholds change(int average, int minimum, UUID userId) {
        // The minimum may be as high as the average, not higher: a value below the average is then always doubtful.
        if (minimum > average) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "The minimum is above the average");
        }
        var organizationId = member.organizationId();
        // One change at a time per organization, each reading what the one before left (GoBD): the audit entry's values
        // before are those that held. A row with rechnum's defaults first, so there is always one to lock.
        jdbc.sql("insert into analysis_thresholds (tenant_id, average, minimum) values (?, ?, ?)"
                        + " on conflict (tenant_id) do nothing")
                .params(
                        organizationId,
                        Assessment.Thresholds.DEFAULT.average(),
                        Assessment.Thresholds.DEFAULT.minimum())
                .update();
        var before = jdbc.sql("select average, minimum from analysis_thresholds where tenant_id = ? for update")
                .param(organizationId)
                .query((row, number) -> new Assessment.Thresholds(row.getInt("average"), row.getInt("minimum")))
                .single();
        if (before.average() == average && before.minimum() == minimum) {
            return read();
        }
        jdbc.sql("""
                        update analysis_thresholds set average = ?, minimum = ?, changed_by = ?, changed_at = ?
                        where tenant_id = ?""")
                .params(average, minimum, userId, OffsetDateTime.now(clock), organizationId)
                .update();
        events.publishEvent(new AuditEvent(
                organizationId,
                userId,
                member.role(),
                "analysis.thresholds_changed",
                new AuditEvent.Target("organization", organizationId),
                Map.of("average", before.average(), "minimum", before.minimum()),
                Map.of("average", average, "minimum", minimum)));
        return read();
    }

    // Named as the invoices name who changed a value: none for an account that no longer exists (#410).
    private @Nullable ChangedBy person(@Nullable UUID userId) {
        if (userId == null) {
            return null;
        }
        var profile = accounts.profilesOf(List.of(userId)).get(userId);
        if (profile == null) {
            return new ChangedBy(null, null, null);
        }
        var name = profile.name();
        var named = name.firstName() != null || name.lastName() != null;
        return new ChangedBy(
                name.firstName(),
                name.lastName(),
                !named && member.membersAmong(List.of(userId)).contains(userId) ? profile.email() : null);
    }

    private record Change(@Nullable UUID by, @Nullable Instant at) {}

    /**
     * The thresholds in force, in percent, with rechnum's defaults to go back to.
     *
     * @param changedBy who set them last; null while the organization has rechnum's defaults
     * @param changedAt when
     */
    record Thresholds(
            int average,
            int minimum,
            int defaultAverage,
            int defaultMinimum,
            @Schema(types = {"object", "null"}) @Nullable ChangedBy changedBy,

            @Schema(
                    types = {"string", "null"},
                    format = "date-time")
            @Nullable
            Instant changedAt) {}

    /** A person by name, or by address where no name is known; all null for an account that no longer exists. */
    record ChangedBy(
            @Schema(types = {"string", "null"}) @Nullable String firstName,
            @Schema(types = {"string", "null"}) @Nullable String lastName,
            @Schema(types = {"string", "null"}) @Nullable String email) {}
}
