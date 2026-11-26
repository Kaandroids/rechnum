package de.rechnum.analysis;

import de.rechnum.organization.CurrentMember;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * The chart of accounts the organization uses (#445, ADR 0055): one of rechnum's standards as it is, or one of the
 * organization's copies (#456). The account assignment proposes accounts from it (ADR 0053), and none until one is
 * chosen. A change goes in the change log, its audit entry names the field (ADR 0051).
 */
@Service
class ChartSettings {

    /** The standards there are; one an organization can use only once rechnum has a standard of it (ADR 0055). */
    enum Chart {
        SKR03,
        SKR04
    }

    private final JdbcClient jdbc;
    private final CurrentMember member;
    private final SettingChanges changes;
    private final ChartCopies copies;

    ChartSettings(JdbcClient jdbc, CurrentMember member, SettingChanges changes, ChartCopies copies) {
        this.jdbc = jdbc;
        this.member = member;
        this.changes = changes;
        this.copies = copies;
    }

    @Transactional(readOnly = true)
    OrganizationChart read() {
        return inUse(member.organizationId());
    }

    /**
     * Chooses the chart to use: a standard, or one of the organization's copies. The same as it stands is no change and
     * writes nothing.
     *
     * @throws ResponseStatusException 400 for neither or both, or SKR 04, which has no standard of rechnum's yet (ADR
     *     0055); 404 for no such copy
     */
    @Transactional
    OrganizationChart change(@Nullable Chart chart, @Nullable UUID copyId, UUID userId) {
        if ((chart == null) == (copyId == null)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "A standard or a copy to use");
        }
        if (chart != null && chart != Chart.SKR03) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Only SKR 03 can be chosen for now");
        }
        var organizationId = member.organizationId();
        // One change at a time per organization, each reading what the one before left (GoBD), as the tax ids.
        jdbc.sql("select pg_advisory_xact_lock(hashtextextended('chart:' || cast(? as text), 0))")
                .param(organizationId)
                .query((row, number) -> 0)
                .single();
        // Held, so a copy deleted at the same moment is not chosen: the foreign key refuses it otherwise.
        var copy = copyId == null ? null : copies.held(copyId);
        var before = inUse(organizationId);
        if (before.chart() == chart
                && Objects.equals(before.copy() == null ? null : before.copy().id(), copyId)) {
            return before;
        }
        jdbc.sql("""
                        insert into organization_charts (tenant_id, chart, copy_id) values (?, ?, ?)
                        on conflict (tenant_id) do update set chart = excluded.chart, copy_id = excluded.copy_id""")
                .params(organizationId, chart == null ? null : chart.name(), copyId)
                .update();
        var after = new OrganizationChart(chart, copy == null ? null : new CopyInUse(copy.id(), copy.name()));
        changes.record(
                "organization.chart_changed",
                null,
                before.shown() == null ? Map.of() : Map.of("chart", before.shown()),
                Map.of("chart", Objects.requireNonNull(after.shown())),
                userId);
        return after;
    }

    private OrganizationChart inUse(UUID organizationId) {
        return jdbc.sql("""
                        select o.chart, c.id, c.name from organization_charts o
                        left join chart_copies c on c.tenant_id = o.tenant_id and c.id = o.copy_id
                        where o.tenant_id = ?""")
                .param(organizationId)
                .query((row, number) -> {
                    var chart = row.getString("chart");
                    var copyId = row.getObject("id", UUID.class);
                    return new OrganizationChart(
                            chart == null ? null : Chart.valueOf(chart),
                            copyId == null ? null : new CopyInUse(copyId, row.getString("name")));
                })
                .optional()
                .orElse(new OrganizationChart(null, null));
    }

    /** A copy in use, by its id and its name. */
    record CopyInUse(UUID id, String name) {}

    /**
     * The chart the organization uses: a standard or one of its copies; both null until it chose one.
     *
     * @param chart the standard in use; null when a copy or none is
     * @param copy the copy in use; null when a standard or none is
     */
    record OrganizationChart(
            @Schema(types = {"string", "null"}) @Nullable Chart chart,
            @Schema(types = {"object", "null"}) @Nullable CopyInUse copy) {

        // In the change log as a person reads it: the standard, or the copy's name in quotes.
        @Nullable
        String shown() {
            return chart != null ? chart.name() : copy != null ? "\"" + copy.name() + "\"" : null;
        }
    }
}
