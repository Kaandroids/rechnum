package de.rechnum.analysis;

import de.rechnum.organization.CurrentMember;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * The chart of accounts the organization books with (#445, ADR 0055): the account assignment proposes accounts from it
 * (ADR 0053), and none until it is chosen. A change goes in the change log, its audit entry names the field (ADR 0051).
 */
@Service
class ChartSettings {

    /** The charts there are; one an organization can choose only once rechnum has a standard of it (ADR 0055). */
    enum Chart {
        SKR03,
        SKR04
    }

    private final JdbcClient jdbc;
    private final CurrentMember member;
    private final SettingChanges changes;

    ChartSettings(JdbcClient jdbc, CurrentMember member, SettingChanges changes) {
        this.jdbc = jdbc;
        this.member = member;
        this.changes = changes;
    }

    @Transactional(readOnly = true)
    OrganizationChart read() {
        return new OrganizationChart(chart(member.organizationId()));
    }

    /**
     * Chooses the chart. The same as it stands is no change and writes nothing.
     *
     * @throws ResponseStatusException 400 for SKR 04, which has no standard of rechnum's yet (ADR 0055)
     */
    @Transactional
    OrganizationChart change(Chart chart, UUID userId) {
        if (chart != Chart.SKR03) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Only SKR 03 can be chosen for now");
        }
        var organizationId = member.organizationId();
        // One change at a time per organization, each reading what the one before left (GoBD), as the tax ids.
        jdbc.sql("select pg_advisory_xact_lock(hashtextextended('chart:' || cast(? as text), 0))")
                .param(organizationId)
                .query((row, number) -> 0)
                .single();
        var before = chart(organizationId);
        if (before == chart) {
            return new OrganizationChart(chart);
        }
        jdbc.sql("""
                        insert into organization_charts (tenant_id, chart) values (?, ?)
                        on conflict (tenant_id) do update set chart = excluded.chart""").params(organizationId, chart.name()).update();
        changes.record(
                "organization.chart_changed",
                null,
                before == null ? Map.of() : Map.of("chart", before.name()),
                Map.of("chart", chart.name()),
                userId);
        return new OrganizationChart(chart);
    }

    private @Nullable Chart chart(UUID organizationId) {
        return jdbc.sql("select chart from organization_charts where tenant_id = ?")
                .param(organizationId)
                .query((row, number) -> Chart.valueOf(row.getString("chart")))
                .optional()
                .orElse(null);
    }

    /** The organization's chart of accounts; null until it chose one. */
    record OrganizationChart(
            @Schema(types = {"string", "null"}) @Nullable Chart chart) {}
}
