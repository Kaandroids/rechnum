package de.rechnum.analysis;

import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;

/**
 * Reads dates as documents print them: German and English notations, and ISO. Day first where digits alone do not say,
 * as German documents write it.
 */
final class PrintedDates {

    private static final Pattern ISO = Pattern.compile("(\\d{4})-(\\d{1,2})-(\\d{1,2})");
    private static final Pattern DIGITS =
            Pattern.compile("(\\d{1,2})\\s*[./-]\\s*(\\d{1,2})\\s*[./-]\\s*(\\d{4}|\\d{2})");
    private static final Pattern DAY_MONTH_YEAR = Pattern.compile("(\\d{1,2})\\.?\\s*(\\p{L}+)\\.?,?\\s*(\\d{4})");
    private static final Pattern MONTH_DAY_YEAR =
            Pattern.compile("(\\p{L}+)\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})");
    private static final Pattern MONTH_YEAR = Pattern.compile("(\\p{L}+)\\.?\\s+(\\d{4})");
    private static final Pattern MONTH_YEAR_DIGITS = Pattern.compile("(\\d{1,2})\\s*[./-]\\s*(\\d{4})");
    private static final Pattern YEAR_MONTH_DIGITS = Pattern.compile("(\\d{4})-(\\d{1,2})");
    private static final Pattern BETWEEN = Pattern.compile("\\s*(?:-|–|—|\\bbis\\b|\\bto\\b)\\s*");

    // By their first three letters, which tell the months apart in German and in English; "mär", "mrz" and "mae"
    // for März.
    private static final Map<String, Integer> MONTHS = Map.ofEntries(
            Map.entry("jan", 1),
            Map.entry("jän", 1),
            Map.entry("feb", 2),
            Map.entry("mär", 3),
            Map.entry("mrz", 3),
            Map.entry("mae", 3),
            Map.entry("mar", 3),
            Map.entry("apr", 4),
            Map.entry("mai", 5),
            Map.entry("may", 5),
            Map.entry("jun", 6),
            Map.entry("jul", 7),
            Map.entry("aug", 8),
            Map.entry("sep", 9),
            Map.entry("okt", 10),
            Map.entry("oct", 10),
            Map.entry("nov", 11),
            Map.entry("dez", 12),
            Map.entry("dec", 12));

    private PrintedDates() {}

    /** The day a text names, such as {@code 16.11.2026}, {@code 16. November 2026} or {@code 2026-11-16}. */
    static Optional<LocalDate> day(String printed) {
        var text = printed.strip();
        var iso = ISO.matcher(text);
        if (iso.matches()) {
            return date(number(iso.group(1)), number(iso.group(2)), number(iso.group(3)));
        }
        var digits = DIGITS.matcher(text);
        if (digits.matches()) {
            var year = number(digits.group(3));
            // Two digits mean this century: no invoice rechnum takes in is older.
            return date(
                    digits.group(3).length() == 2 ? 2000 + year : year,
                    number(digits.group(2)),
                    number(digits.group(1)));
        }
        var named = DAY_MONTH_YEAR.matcher(text);
        if (named.matches()) {
            return month(named.group(2)).flatMap(month -> date(number(named.group(3)), month, number(named.group(1))));
        }
        var english = MONTH_DAY_YEAR.matcher(text);
        if (english.matches()) {
            return month(english.group(1))
                    .flatMap(month -> date(number(english.group(3)), month, number(english.group(2))));
        }
        return Optional.empty();
    }

    /** The month a text names without a day, such as {@code November 2026}, {@code 11/2026} or {@code 2026-11}. */
    static Optional<YearMonth> wholeMonth(String printed) {
        var text = printed.strip();
        var named = MONTH_YEAR.matcher(text);
        if (named.matches()) {
            return month(named.group(1)).flatMap(month -> yearMonth(number(named.group(2)), month));
        }
        var digits = MONTH_YEAR_DIGITS.matcher(text);
        if (digits.matches()) {
            return yearMonth(number(digits.group(2)), number(digits.group(1)));
        }
        var iso = YEAR_MONTH_DIGITS.matcher(text);
        if (iso.matches()) {
            return yearMonth(number(iso.group(1)), number(iso.group(2)));
        }
        return Optional.empty();
    }

    /** The two days of a period printed as one text, such as {@code 01.11.2026 - 30.11.2026}. */
    static Optional<LocalDate[]> period(String printed) {
        var text = printed.strip();
        // An ISO date has hyphens of its own, so every place the text could be split at is tried.
        var between = BETWEEN.matcher(text);
        while (between.find()) {
            var from = day(text.substring(0, between.start()));
            var to = day(text.substring(between.end()));
            if (from.isPresent() && to.isPresent()) {
                return Optional.of(new LocalDate[] {from.get(), to.get()});
            }
        }
        return Optional.empty();
    }

    private static Optional<Integer> month(String name) {
        var letters = name.toLowerCase(Locale.ROOT);
        return letters.length() < 3 ? Optional.empty() : Optional.ofNullable(MONTHS.get(letters.substring(0, 3)));
    }

    private static Optional<LocalDate> date(int year, int month, int day) {
        try {
            return Optional.of(LocalDate.of(year, month, day));
        } catch (DateTimeException e) {
            // A day that does not exist, such as 31.02.
            return Optional.empty();
        }
    }

    private static Optional<YearMonth> yearMonth(int year, int month) {
        return month >= 1 && month <= 12 ? Optional.of(YearMonth.of(year, month)) : Optional.empty();
    }

    private static int number(String digits) {
        return Integer.parseInt(digits);
    }
}
