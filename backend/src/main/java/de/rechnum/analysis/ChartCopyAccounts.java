package de.rechnum.analysis;

import de.rechnum.analysis.ChartCopies.ChartAccount;
import de.rechnum.chart.StandardChart;
import de.rechnum.organization.CurrentMember;
import java.util.LinkedHashMap;
import java.util.List;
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
 * The accounts of an organization's copy of a chart, as it changes them (#457, ADR 0055): a standard account changed
 * part by part, its own accounts with free four-digit numbers, an account not used, and a changed one back to the
 * standard. A copy keeps only what differs, so a part set back to the standard's is no change. Each change goes in the
 * change log with its copy, its audit entry names the fields (ADR 0051). The standards themselves are never changed.
 */
@Service
class ChartCopyAccounts {

    /** More would no longer say what an account is for. */
    static final int MOST_EXAMPLES = 30;

    private final JdbcClient jdbc;
    private final CurrentMember member;
    private final SettingChanges changes;
    private final ChartCopies copies;

    ChartCopyAccounts(JdbcClient jdbc, CurrentMember member, SettingChanges changes, ChartCopies copies) {
        this.jdbc = jdbc;
        this.member = member;
        this.changes = changes;
        this.copies = copies;
    }

    /**
     * Changes an account of the copy: a standard one, keeping only the parts that differ from the standard's, or one of
     * the copy's own.
     *
     * @throws ResponseStatusException 400 for texts the analysis could not read; 404 for no such copy or account
     */
    @Transactional
    ChartAccount change(UUID copyId, String number, Texts texts, UUID userId) {
        copies.lock();
        var chart = standardOf(copyId);
        var written = texts.written(categories(chart));
        var own = Boolean.TRUE.equals(stored(copyId, number));
        // An account of the copy's own stays its own, even once a new standard version has its number too.
        var standard = own ? null : standardAccount(chart, number);
        var before = account(copyId, number);
        if (standard == null && !own) {
            throw refused(HttpStatus.NOT_FOUND, "No such account");
        }
        if (standard == null) {
            jdbc.sql("""
                            update chart_copy_accounts set name = ?, category = ?, description = ?, fits_for = ?,
                                not_for = ?
                            where tenant_id = ? and copy_id = ? and number = ?""")
                    .params(
                            written.name(),
                            written.category(),
                            written.description(),
                            written.fitsFor().toArray(String[]::new),
                            written.notFor().toArray(String[]::new),
                            member.organizationId(),
                            copyId,
                            number)
                    .update();
        } else {
            // Only what differs from the standard: a part the same as the standard's follows the standard. The
            // standard's texts written as the given ones are, so saving an account unedited changes nothing.
            var name = differing(written.name(), OwnWords.written(standard.name()));
            var category = differing(written.category(), standard.category());
            var description =
                    differing(written.description(), standard.description().strip());
            var fitsFor = differing(written.fitsFor(), Texts.writtenExamples(standard.fitsFor()));
            var notFor = differing(written.notFor(), Texts.writtenExamples(standard.notFor()));
            jdbc.sql("""
                            insert into chart_copy_accounts
                                (tenant_id, copy_id, number, name, category, description, fits_for, not_for)
                            values (?, ?, ?, ?, ?, ?, ?, ?)
                            on conflict (copy_id, number) do update set name = excluded.name,
                                category = excluded.category, description = excluded.description,
                                fits_for = excluded.fits_for, not_for = excluded.not_for""")
                    .params(
                            member.organizationId(),
                            copyId,
                            number,
                            name,
                            category,
                            description,
                            fitsFor == null ? null : fitsFor.toArray(String[]::new),
                            notFor == null ? null : notFor.toArray(String[]::new))
                    .update();
            removeIfNothingLeft(copyId, number);
        }
        var after = shown(copyId, number);
        changes.recordForCopy("chart.account_changed", copyId, values(number, before), values(number, after), userId);
        return after;
    }

    /**
     * Adds an account of the copy's own.
     *
     * @throws ResponseStatusException 400 for no four-digit number or texts the analysis could not read; 404 for no
     *     such copy; 409 for a number the copy has already, its standard's too
     */
    @Transactional
    ChartAccount add(UUID copyId, String number, Texts texts, UUID userId) {
        if (number == null || !number.matches("\\d{4}")) {
            throw refused(HttpStatus.BAD_REQUEST, "A four-digit number");
        }
        copies.lock();
        var chart = standardOf(copyId);
        var written = texts.written(categories(chart));
        // A row the copy keeps counts even when the merged view leaves it out: a change of an account a new standard
        // version no longer has.
        if (standardAccount(chart, number) != null || stored(copyId, number) != null) {
            throw refused(HttpStatus.CONFLICT, "The copy has this number already");
        }
        jdbc.sql("""
                        insert into chart_copy_accounts
                            (tenant_id, copy_id, number, name, category, description, fits_for, not_for, own)
                        values (?, ?, ?, ?, ?, ?, ?, ?, true)""")
                .params(
                        member.organizationId(),
                        copyId,
                        number,
                        written.name(),
                        written.category(),
                        written.description(),
                        written.fitsFor().toArray(String[]::new),
                        written.notFor().toArray(String[]::new))
                .update();
        var after = shown(copyId, number);
        changes.recordForCopy("chart.account_added", copyId, Map.of(), values(number, after), userId);
        return after;
    }

    /**
     * Marks an account as used or not: one not used is never a candidate.
     *
     * @throws ResponseStatusException 404 for no such copy or account
     */
    @Transactional
    ChartAccount use(UUID copyId, String number, boolean unused, UUID userId) {
        copies.lock();
        copies.held(copyId);
        var before = shown(copyId, number);
        if (before.unused() == unused) {
            return before;
        }
        jdbc.sql("""
                        insert into chart_copy_accounts (tenant_id, copy_id, number, unused) values (?, ?, ?, ?)
                        on conflict (copy_id, number) do update set unused = excluded.unused""").params(member.organizationId(), copyId, number, unused).update();
        removeIfNothingLeft(copyId, number);
        changes.recordForCopy(
                "chart.account_unused",
                copyId,
                Map.of(number + ".unused", String.valueOf(before.unused())),
                Map.of(number + ".unused", String.valueOf(unused)),
                userId);
        return shown(copyId, number);
    }

    /**
     * Sets a changed standard account back to the standard; whether it is used stays.
     *
     * @throws ResponseStatusException 404 for no such copy or standard account
     */
    @Transactional
    ChartAccount reset(UUID copyId, String number, UUID userId) {
        copies.lock();
        if (standardAccount(standardOf(copyId), number) == null) {
            throw refused(HttpStatus.NOT_FOUND, "No such account of the standard");
        }
        var before = account(copyId, number);
        if (before == null || !before.changed()) {
            return shown(copyId, number);
        }
        jdbc.sql("""
                        update chart_copy_accounts set name = null, category = null, description = null,
                            fits_for = null, not_for = null
                        where tenant_id = ? and copy_id = ? and number = ?""").params(member.organizationId(), copyId, number).update();
        removeIfNothingLeft(copyId, number);
        var after = shown(copyId, number);
        changes.recordForCopy("chart.account_reset", copyId, values(number, before), values(number, after), userId);
        return after;
    }

    /**
     * Removes an account of the copy's own; invoices that use it keep it. A standard account is marked as not used
     * instead.
     *
     * @throws ResponseStatusException 400 for a standard account; 404 for no such copy or account
     */
    @Transactional
    void remove(UUID copyId, String number, UUID userId) {
        copies.lock();
        if (standardAccount(standardOf(copyId), number) != null) {
            throw refused(HttpStatus.BAD_REQUEST, "A standard account is not removed but not used");
        }
        var before = account(copyId, number);
        if (before == null || !before.own()) {
            throw refused(HttpStatus.NOT_FOUND, "No such account");
        }
        jdbc.sql("delete from chart_copy_accounts where tenant_id = ? and copy_id = ? and number = ?")
                .params(member.organizationId(), copyId, number)
                .update();
        changes.recordForCopy("chart.account_removed", copyId, values(number, before), Map.of(), userId);
    }

    // The standard the copy was made from, whose accounts it changes. @throws ResponseStatusException 404 for no copy
    private StandardChart standardOf(UUID copyId) {
        return copies.standard(copies.held(copyId).standard());
    }

    private static List<String> categories(StandardChart chart) {
        return chart.categories().stream().map(StandardChart.Category::code).toList();
    }

    private static StandardChart.@Nullable Account standardAccount(StandardChart chart, String number) {
        return chart.accounts().stream()
                .filter(account -> account.number().equals(number))
                .findFirst()
                .orElse(null);
    }

    // The account as the copy reads it, merged with its standard; none for a number it does not have.
    private @Nullable ChartAccount account(UUID copyId, String number) {
        return copies.copyAccounts(copyId).stream()
                .filter(account -> account.number().equals(number))
                .findFirst()
                .orElse(null);
    }

    private ChartAccount shown(UUID copyId, String number) {
        var account = account(copyId, number);
        if (account == null) {
            throw refused(HttpStatus.NOT_FOUND, "No such account");
        }
        return account;
    }

    // A row that says nothing differs from the standard is no difference: the account is the standard's again.
    private void removeIfNothingLeft(UUID copyId, String number) {
        jdbc.sql("""
                        delete from chart_copy_accounts where tenant_id = ? and copy_id = ? and number = ? and not own
                            and not unused and name is null and category is null and description is null
                            and fits_for is null and not_for is null""").params(member.organizationId(), copyId, number).update();
    }

    // Whether the copy keeps a row for the number: true for one of its own, false for a change, null for none.
    private @Nullable Boolean stored(UUID copyId, String number) {
        return jdbc.sql("select own from chart_copy_accounts where tenant_id = ? and copy_id = ? and number = ?")
                .params(member.organizationId(), copyId, number)
                .query((row, index) -> row.getBoolean("own"))
                .optional()
                .orElse(null);
    }

    private static <T> @Nullable T differing(T given, T standard) {
        return given.equals(standard) ? null : given;
    }

    // In the change log as a person reads them, by the account's number: its texts, examples one per line.
    private static Map<String, @Nullable String> values(String number, @Nullable ChartAccount account) {
        var values = new LinkedHashMap<String, @Nullable String>();
        values.put(number + ".name", account == null ? null : account.name());
        values.put(number + ".category", account == null ? null : account.category());
        values.put(number + ".description", account == null ? null : account.description());
        values.put(number + ".fitsFor", account == null ? null : String.join("\n", account.fitsFor()));
        values.put(number + ".notFor", account == null ? null : String.join("\n", account.notFor()));
        return values;
    }

    private static ResponseStatusException refused(HttpStatus status, String why) {
        return new ResponseStatusException(status, why);
    }

    /**
     * What a person gives of an account: what the analysis reads to find it (ADR 0053).
     *
     * @param category one of the chart's categories
     * @param fitsFor what it is for ("Passt für"), one example each
     * @param notFor what it is not for ("Passt nicht für"), without sending to another account (ADR 0057)
     */
    record Texts(String name, String category, String description, List<String> fitsFor, List<String> notFor) {

        /**
         * As kept: spaces written as one, examples without blank ones.
         *
         * @throws ResponseStatusException 400 for a blank or too long name or description, a category not of the chart,
         *     or examples too many or too long
         */
        Texts written(List<String> categories) {
            var writtenName = OwnWords.written(Objects.requireNonNullElse(name, ""));
            var writtenDescription = Objects.requireNonNullElse(description, "").strip();
            if (!OwnWords.fits(writtenName, 200) || !OwnWords.fits(writtenDescription, 2000)) {
                throw refused(HttpStatus.BAD_REQUEST, "A name of up to 200 and a description of up to 2000 characters");
            }
            if (!categories.contains(category)) {
                throw refused(HttpStatus.BAD_REQUEST, "No category of the chart");
            }
            return new Texts(writtenName, category, writtenDescription, examples(fitsFor), examples(notFor));
        }

        private static List<String> examples(@Nullable List<String> given) {
            var examples = writtenExamples(Objects.requireNonNullElse(given, List.of()));
            if (examples.size() > MOST_EXAMPLES
                    || examples.stream().anyMatch(example -> !OwnWords.fits(example, 300))) {
                throw refused(HttpStatus.BAD_REQUEST, "At most " + MOST_EXAMPLES + " examples of up to 300 characters");
            }
            return examples;
        }

        // Each with single spaces, the blank ones left out.
        static List<String> writtenExamples(List<String> given) {
            return given.stream()
                    .filter(Objects::nonNull)
                    .map(OwnWords::written)
                    .filter(example -> !example.isEmpty())
                    .toList();
        }
    }
}
