package de.rechnum.analysis;

import de.rechnum.analysis.ChartSettings.Chart;
import de.rechnum.chart.StandardChart;
import de.rechnum.chart.StandardCharts;
import de.rechnum.organization.CurrentMember;
import io.swagger.v3.oas.annotations.media.Schema;
import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * The charts an organization can use (ADR 0055, #456): rechnum's standards, used as they are and never changed, and the
 * organization's own named copies. A copy keeps only what differs from its standard, so every other account is the
 * standard's and follows a new version of it. Each change goes in the change log, its audit entry names the fields (ADR
 * 0051).
 */
@Service
class ChartCopies {

    private final JdbcClient jdbc;
    private final CurrentMember member;
    private final SettingChanges changes;
    private final StandardCharts standards;

    ChartCopies(JdbcClient jdbc, CurrentMember member, SettingChanges changes, StandardCharts standards) {
        this.jdbc = jdbc;
        this.member = member;
        this.changes = changes;
        this.standards = standards;
    }

    /**
     * The standards, the ones rechnum has a standard of offered, the organization's copies by name, and rechnum's
     * categories, which every chart shares (ADR 0057).
     */
    @Transactional(readOnly = true)
    Charts list() {
        return new Charts(
                List.of(
                        new StandardSummary(
                                Chart.SKR03, true, standards.skr03().accounts().size()),
                        new StandardSummary(Chart.SKR04, false, 0)),
                copies(null),
                standards.skr03().categories());
    }

    /**
     * One change of the charts at a time per organization, choosing the one in use too, each reading what the one
     * before left (GoBD): a copy chosen while it is deleted, or renamed twice at once, would leave the change log
     * saying what never held.
     */
    void lock() {
        jdbc.sql("select pg_advisory_xact_lock(hashtextextended('chart:' || cast(? as text), 0))")
                .param(member.organizationId())
                .query((row, number) -> 0)
                .single();
    }

    /**
     * Copies a standard, or one of the organization's copies with what it changed, into a copy with a name of its own.
     *
     * @throws ResponseStatusException 400 for neither or both to copy from, a standard rechnum has none of yet, or a
     *     name blank or longer than 80; 404 for no such copy; 409 for a name another copy has
     */
    @Transactional
    CopySummary copy(@Nullable Chart fromStandard, @Nullable UUID fromCopy, String name, UUID userId) {
        if ((fromStandard == null) == (fromCopy == null)) {
            throw refused(HttpStatus.BAD_REQUEST, "A standard or a copy to copy from");
        }
        var written = name(name);
        var organizationId = member.organizationId();
        lock();
        var standard = fromCopy == null ? offered(fromStandard) : held(fromCopy).standard();
        UUID id;
        try {
            id = jdbc.sql("insert into chart_copies (tenant_id, name, standard) values (?, ?, ?) returning id")
                    .params(organizationId, written, standard.name())
                    .query(UUID.class)
                    .single();
        } catch (DuplicateKeyException e) {
            throw refused(HttpStatus.CONFLICT, "Another copy has this name");
        }
        if (fromCopy != null) {
            jdbc.sql("""
                            insert into chart_copy_accounts
                                (tenant_id, copy_id, number, name, category, description, fits_for, not_for, own, unused)
                            select tenant_id, ?, number, name, category, description, fits_for, not_for, own, unused
                            from chart_copy_accounts where tenant_id = ? and copy_id = ?""").params(id, organizationId, fromCopy).update();
        }
        var values = new LinkedHashMap<String, @Nullable String>();
        values.put("name", written);
        values.put("standard", standard.name());
        changes.recordForCopy("chart.copy_added", id, Map.of(), values, userId);
        return summary(id);
    }

    /**
     * @throws ResponseStatusException 400 for a name blank or longer than 80; 404 for no such copy; 409 for a name
     *     another copy has
     */
    @Transactional
    CopySummary rename(UUID id, String name, UUID userId) {
        var written = name(name);
        lock();
        var before = held(id);
        if (!before.name().equals(written)) {
            try {
                jdbc.sql("update chart_copies set name = ? where tenant_id = ? and id = ?")
                        .params(written, member.organizationId(), id)
                        .update();
            } catch (DuplicateKeyException e) {
                throw refused(HttpStatus.CONFLICT, "Another copy has this name");
            }
            changes.recordForCopy(
                    "chart.copy_renamed", id, Map.of("name", before.name()), Map.of("name", written), userId);
        }
        return summary(id);
    }

    /**
     * Deletes a copy with what it changed; invoices assigned from it keep their accounts.
     *
     * @throws ResponseStatusException 404 for no such copy; 409 for the copy in use
     */
    @Transactional
    void delete(UUID id, UUID userId) {
        lock();
        var copy = held(id);
        var inUse = jdbc.sql("select count(*) from organization_charts where tenant_id = ? and copy_id = ?")
                        .params(member.organizationId(), id)
                        .query(Integer.class)
                        .single()
                > 0;
        if (inUse) {
            throw refused(HttpStatus.CONFLICT, "The chart in use cannot be deleted");
        }
        jdbc.sql("delete from chart_copies where tenant_id = ? and id = ?")
                .params(member.organizationId(), id)
                .update();
        var values = new LinkedHashMap<String, @Nullable String>();
        values.put("name", copy.name());
        values.put("standard", copy.standard().name());
        changes.recordForCopy("chart.copy_deleted", id, values, Map.of(), userId);
    }

    /**
     * A standard's accounts as rechnum ships them.
     *
     * @throws ResponseStatusException 404 for a standard rechnum has none of yet
     */
    @Transactional(readOnly = true)
    List<ChartAccount> standardAccounts(Chart chart) {
        return standard(chart).accounts().stream()
                .map(account -> account(account, null))
                .toList();
    }

    /**
     * A copy's accounts: its standard's, each as the copy changed it, and the copy's own, by number.
     *
     * @throws ResponseStatusException 404 for no such copy
     */
    @Transactional(readOnly = true)
    List<ChartAccount> copyAccounts(UUID id) {
        return accountsOf(member.organizationId(), held(id));
    }

    /**
     * A copy's accounts as {@link #copyAccounts} gives them, of the given organization in the caller's transaction, as
     * the analysis reads them.
     *
     * @return none for a copy the organization does not have
     */
    List<ChartAccount> accountsOf(UUID organizationId, UUID copyId) {
        return jdbc.sql("select name, standard from chart_copies where tenant_id = ? and id = ?")
                .params(organizationId, copyId)
                .query((row, number) ->
                        new Held(copyId, row.getString("name"), Chart.valueOf(row.getString("standard"))))
                .optional()
                .map(copy -> accountsOf(organizationId, copy))
                .orElse(List.of());
    }

    private List<ChartAccount> accountsOf(UUID organizationId, Held copy) {
        var id = copy.id();
        var differences = new LinkedHashMap<String, Difference>();
        jdbc.sql("""
                        select number, name, category, description, fits_for, not_for, own, unused
                        from chart_copy_accounts where tenant_id = ? and copy_id = ?""")
                .params(organizationId, id)
                .query((row, number) -> Map.entry(row.getString("number"), difference(row)))
                .list()
                .forEach(entry -> differences.put(entry.getKey(), entry.getValue()));
        var accounts = new ArrayList<ChartAccount>();
        for (var account : standard(copy.standard()).accounts()) {
            accounts.add(account(account, differences.remove(account.number())));
        }
        // What is left is the copy's own; a change of an account a new standard version no longer has goes with it.
        for (var own : differences.entrySet()) {
            var difference = own.getValue();
            if (!difference.own()) {
                continue;
            }
            accounts.add(new ChartAccount(
                    own.getKey(),
                    Objects.requireNonNull(difference.name()),
                    Objects.requireNonNull(difference.category()),
                    Objects.requireNonNull(difference.description()),
                    Objects.requireNonNullElse(difference.fitsFor(), List.of()),
                    Objects.requireNonNullElse(difference.notFor(), List.of()),
                    false,
                    false,
                    true,
                    difference.unused()));
        }
        accounts.sort(Comparator.comparing(ChartAccount::number));
        return accounts;
    }

    /** The copy as the organization holds it. @throws ResponseStatusException 404 for none */
    Held held(UUID id) {
        return jdbc.sql("select name, standard from chart_copies where tenant_id = ? and id = ?")
                .params(member.organizationId(), id)
                .query((row, number) -> new Held(id, row.getString("name"), Chart.valueOf(row.getString("standard"))))
                .optional()
                .orElseThrow(() -> refused(HttpStatus.NOT_FOUND, "No such copy"));
    }

    // The organization's copies by name, or the one asked for.
    private List<CopySummary> copies(@Nullable UUID only) {
        return jdbc.sql("""
                        select c.id, c.name, c.standard,
                            count(a.number) filter (where not a.own and coalesce(a.name, a.category, a.description,
                                cast(a.fits_for as text), cast(a.not_for as text)) is not null) as changed,
                            count(a.number) filter (where a.own) as own,
                            count(a.number) filter (where a.unused) as unused
                        from chart_copies c left join chart_copy_accounts a on a.copy_id = c.id
                        where c.tenant_id = ? and (cast(? as uuid) is null or c.id = ?)
                        group by c.id order by lower(c.name)""")
                .params(member.organizationId(), only, only)
                .query((row, number) -> new CopySummary(
                        row.getObject("id", UUID.class),
                        row.getString("name"),
                        Chart.valueOf(row.getString("standard")),
                        row.getInt("changed"),
                        row.getInt("own"),
                        row.getInt("unused")))
                .list();
    }

    private CopySummary summary(UUID id) {
        return copies(id).getFirst();
    }

    /** The standard of a chart rechnum ships. @throws ResponseStatusException 404 for one it has none of yet */
    StandardChart standard(Chart chart) {
        if (chart != Chart.SKR03) {
            throw refused(HttpStatus.NOT_FOUND, "No standard of " + chart + " yet");
        }
        return standards.skr03();
    }

    private static Chart offered(Chart chart) {
        if (chart != Chart.SKR03) {
            throw refused(HttpStatus.BAD_REQUEST, "Only SKR 03 can be copied for now");
        }
        return chart;
    }

    private static String name(String name) {
        var written = name == null ? "" : OwnWords.written(name);
        if (!OwnWords.fits(written, 80)) {
            throw refused(HttpStatus.BAD_REQUEST, "A name of 1 to 80 characters");
        }
        return written;
    }

    // The standard's account, with what a copy changed of it, part by part: a part not set is the standard's.
    private static ChartAccount account(StandardChart.Account account, @Nullable Difference difference) {
        return new ChartAccount(
                account.number(),
                difference == null ? account.name() : Objects.requireNonNullElse(difference.name(), account.name()),
                difference == null
                        ? account.category()
                        : Objects.requireNonNullElse(difference.category(), account.category()),
                difference == null
                        ? account.description()
                        : Objects.requireNonNullElse(difference.description(), account.description()),
                difference == null
                        ? account.fitsFor()
                        : Objects.requireNonNullElse(difference.fitsFor(), account.fitsFor()),
                difference == null
                        ? account.notFor()
                        : Objects.requireNonNullElse(difference.notFor(), account.notFor()),
                account.automatic(),
                difference != null && difference.changed(),
                false,
                difference != null && difference.unused());
    }

    private static Difference difference(ResultSet row) throws SQLException {
        return new Difference(
                row.getString("name"),
                row.getString("category"),
                row.getString("description"),
                texts(row.getArray("fits_for")),
                texts(row.getArray("not_for")),
                row.getBoolean("own"),
                row.getBoolean("unused"));
    }

    private static @Nullable List<String> texts(@Nullable Array array) throws SQLException {
        return array == null ? null : Arrays.asList((String[]) array.getArray());
    }

    private static ResponseStatusException refused(HttpStatus status, String why) {
        return new ResponseStatusException(status, why);
    }

    private record Difference(
            @Nullable String name,
            @Nullable String category,
            @Nullable String description,
            @Nullable List<String> fitsFor,
            @Nullable List<String> notFor,
            boolean own,
            boolean unused) {

        // A part of the standard's account it says otherwise; only not used is no change of it.
        boolean changed() {
            return name != null || category != null || description != null || fitsFor != null || notFor != null;
        }
    }

    /** A copy as it is held: what a change of it needs to know. */
    record Held(UUID id, String name, Chart standard) {}

    /** rechnum's standards; one is offered once rechnum has a standard of it (ADR 0055). */
    record StandardSummary(Chart chart, boolean offered, int accounts) {}

    /**
     * One of the organization's copies.
     *
     * @param changed accounts of the standard it changed
     * @param own accounts of its own
     * @param unused accounts it does not use
     */
    record CopySummary(UUID id, String name, Chart standard, int changed, int own, int unused) {}

    /** @param categories in the order the pages show them, each saying for which invoices its accounts are proposed */
    record Charts(List<StandardSummary> standards, List<CopySummary> copies, List<StandardChart.Category> categories) {}

    /**
     * An account of a chart as the page shows it and the analysis reads it (ADR 0053).
     *
     * @param automatic as the standard says: a copy does not change it (ADR 0055)
     * @param changed a standard account the copy changed
     * @param own an account of the copy's own
     * @param unused never a candidate
     */
    record ChartAccount(
            String number,
            String name,

            @Schema(description = "One of the standard's categories")
            String category,

            String description,
            List<String> fitsFor,
            List<String> notFor,
            boolean automatic,
            boolean changed,
            boolean own,
            boolean unused) {}
}
