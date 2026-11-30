package de.rechnum.analysis;

import de.rechnum.organization.CurrentMember;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Size;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * What the organization earns its money with (#445): the account assignment needs it to put a cost on the right account
 * (ADR 0053). Several, none required, each from rechnum's list by a stable code or in the organization's own words;
 * with several, one is the main line of business, which the assignment weighs first. A change goes in the change log,
 * its audit entry names the fields (ADR 0051).
 */
@Service
class LinesOfBusinessSettings {

    /** More would no longer say what the organization does. */
    static final int MOST = 30;

    /** rechnum's list, by codes the analysis can rely on whatever the words shown. */
    enum LineOfBusiness {
        RETAIL,
        WHOLESALE,
        ONLINE_RETAIL,
        CRAFTS,
        CONSTRUCTION,
        HOSPITALITY,
        IT_AND_SOFTWARE,
        CONSULTING,
        LEGAL_AND_TAX_ADVICE,
        HEALTH_AND_CARE,
        MANUFACTURING,
        TRANSPORT_AND_LOGISTICS,
        REAL_ESTATE,
        MARKETING_AND_MEDIA,
        EDUCATION,
        AGRICULTURE,
        NON_PROFIT
    }

    private final JdbcClient jdbc;
    private final CurrentMember member;
    private final SettingChanges changes;

    LinesOfBusinessSettings(JdbcClient jdbc, CurrentMember member, SettingChanges changes) {
        this.jdbc = jdbc;
        this.member = member;
        this.changes = changes;
    }

    @Transactional(readOnly = true)
    LinesOfBusiness read() {
        return read(member.organizationId());
    }

    /**
     * Replaces them, in the order given. Own words are written with single spaces. With any, one is the main: the one
     * given, else the first. The same as they stand is no change and writes nothing.
     *
     * @throws ResponseStatusException 400 if a line is neither or both of a code and own words, own words are blank or
     *     longer than 80, one is there twice whatever the case, there are more than {@link #MOST}, the main is none of
     *     them, or none is left of those there were
     */
    @Transactional
    LinesOfBusiness change(List<Line> lines, @Nullable Integer main, UUID userId) {
        return change(lines, main, changes.by(userId));
    }

    /** As {@link #change(List, Integer, UUID)}, by someone acting in an organization given (ADR 0064). */
    @Transactional
    LinesOfBusiness change(List<Line> lines, @Nullable Integer main, SettingChanges.By by) {
        var next = normalised(lines, main);
        var organizationId = by.organizationId();
        // One change at a time per organization, each reading what the one before left (GoBD), as the tax ids.
        jdbc.sql("select pg_advisory_xact_lock(hashtextextended('lines-of-business:' || cast(? as text), 0))")
                .param(organizationId)
                .query((row, number) -> 0)
                .single();
        var before = read(organizationId);
        if (before.equals(next)) {
            return before;
        }
        // At least one stays, as the setup requires one (ADR 0065, #525):
        // the account assignment proposes accounts by them. An organization with none, set up before, keeps none.
        if (next.lines().isEmpty()) {
            throw refused("At least one line of business stays");
        }
        jdbc.sql("delete from organization_lines_of_business where tenant_id = ?")
                .param(organizationId)
                .update();
        for (var position = 0; position < next.lines().size(); position++) {
            var line = next.lines().get(position);
            jdbc.sql("""
                            insert into organization_lines_of_business (tenant_id, position, code, own, main)
                            values (?, ?, ?, ?, ?)""")
                    .params(
                            organizationId,
                            position,
                            line.code() == null ? null : line.code().name(),
                            line.own(),
                            next.main() != null && next.main() == position)
                    .update();
        }
        changes.record("organization.lines_of_business_changed", null, values(before), values(next), by);
        return next;
    }

    /** In the caller's transaction and in the given organization. */
    LinesOfBusiness read(UUID organizationId) {
        var main = new Integer[] {null};
        var lines = jdbc.sql("""
                        select code, own, main from organization_lines_of_business
                        where tenant_id = ? order by position""")
                .param(organizationId)
                .query((row, number) -> {
                    if (row.getBoolean("main")) {
                        main[0] = number;
                    }
                    var code = row.getString("code");
                    return new Line(code == null ? null : LineOfBusiness.valueOf(code), row.getString("own"));
                })
                .list();
        return new LinesOfBusiness(lines, main[0]);
    }

    private static LinesOfBusiness normalised(List<Line> lines, @Nullable Integer main) {
        if (lines.size() > MOST) {
            throw refused("More than " + MOST + " lines of business");
        }
        var seen = new HashSet<String>();
        var next = new ArrayList<Line>();
        for (var line : lines) {
            if ((line.code() == null) == (line.own() == null)) {
                throw refused("A line of business is a code or own words");
            }
            var own = line.own() == null ? null : OwnWords.written(line.own());
            if (own != null && !OwnWords.fits(own, 80)) {
                throw refused("Own words of 1 to 80 characters");
            }
            // Own words apart from the codes, as the settings page keeps them: own words "Retail" are not RETAIL.
            var key = own == null ? line.code().name() : "own:" + own.toLowerCase(Locale.ROOT);
            if (!seen.add(key)) {
                throw refused("A line of business twice");
            }
            next.add(new Line(line.code(), own));
        }
        if (main != null && (main < 0 || main >= next.size())) {
            throw refused("The main line of business is none of them");
        }
        return new LinesOfBusiness(next, next.isEmpty() ? null : main == null ? 0 : main);
    }

    private static ResponseStatusException refused(String why) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, why);
    }

    // In the change log as a person reads them: codes and own words in their order, and the main one.
    private static Map<String, @Nullable String> values(LinesOfBusiness lines) {
        var values = new LinkedHashMap<String, @Nullable String>();
        values.put("linesOfBusiness", lines.lines().stream().map(Line::shown).collect(Collectors.joining(", ")));
        values.put(
                "main",
                lines.main() == null ? null : lines.lines().get(lines.main()).shown());
        return values;
    }

    /**
     * One line of business: from rechnum's list, or in the organization's own words.
     *
     * @param code null for own words
     * @param own null for one from the list
     */
    record Line(
            @Schema(types = {"string", "null"}) @Nullable LineOfBusiness code,

            @Schema(types = {"string", "null"}) @Size(max = 200) @Nullable
            String own) {

        // Own words in quotes, so they never read as a code, nor a code changed to its own name as no change.
        private String shown() {
            return own == null ? code.name() : "\"" + own + "\"";
        }
    }

    /**
     * The organization's lines of business, in their order.
     *
     * @param main the index of the main one; null when there are none
     */
    record LinesOfBusiness(
            List<Line> lines,
            @Schema(types = {"integer", "null"}) @Nullable Integer main) {}
}
