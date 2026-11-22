package de.rechnum.analysis;

import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.HashMap;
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
    private static final Pattern DIGITS = Pattern.compile("(\\d{1,2}) ?[./-] ?(\\d{1,2}) ?[./-] ?(\\d{4}|\\d{2})");
    private static final Pattern DAY_MONTH_YEAR = Pattern.compile("(\\d{1,2})\\.? ?(\\p{L}+)\\.?,? ?(\\d{4})");
    private static final Pattern MONTH_DAY_YEAR =
            Pattern.compile("(\\p{L}+)\\.? (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})");
    private static final Pattern MONTH_YEAR = Pattern.compile("(\\p{L}+)\\.? (\\d{4})");
    private static final Pattern MONTH_YEAR_DIGITS = Pattern.compile("(\\d{1,2}) ?[./-] ?(\\d{4})");
    private static final Pattern YEAR_MONTH_DIGITS = Pattern.compile("(\\d{4})-(\\d{1,2})");
    // A day whose month, or month and year, are printed only with the day that ends the period: "01.11." or "01.".
    private static final Pattern DAY_WITHOUT_YEAR = Pattern.compile("(\\d{1,2})\\.(?: ?(\\d{1,2})\\.?)?");
    private static final Pattern BETWEEN =
            Pattern.compile(" ?(?:-|\\bbis zum\\b|\\bbis\\b|\\bto\\b) ?", Pattern.CASE_INSENSITIVE);
    private static final Pattern BEFORE_A_PERIOD = Pattern.compile("^(?:vom|von|ab|from) ", Pattern.CASE_INSENSITIVE);

    // Whole names and the abbreviations in use: German and English, and the names in the languages of the
    // neighbours whose invoices arrive most. Not a word's first letters: "Marketing" is no March.
    private static final Map<String, Integer> MONTHS = months(
            "januar january jänner jan jän janvier januari gennaio enero",
            "februar february feber feb febr février februari febbraio febrero",
            "märz maerz marz march mär mrz mar mars maart marzo",
            "april apr avril aprile abril",
            "mai may mei maggio mayo",
            "juni june jun juin giugno junio",
            "juli july jul juillet luglio julio",
            "august aug août augustus agosto",
            "september sept sep septembre settembre septiembre",
            "oktober october okt oct octobre ottobre octubre",
            "november nov novembre noviembre",
            "dezember december dez dec décembre dicembre diciembre");

    private PrintedDates() {}

    /** The day a text names, such as {@code 16.11.2026}, {@code 16. November 2026} or {@code 2026-11-16}. */
    static Optional<LocalDate> day(String printed) {
        var text = Printed.plain(printed);
        var iso = ISO.matcher(text);
        if (iso.matches()) {
            return date(number(iso.group(1)), number(iso.group(2)), number(iso.group(3)));
        }
        var digits = DIGITS.matcher(text);
        if (digits.matches()) {
            var year = number(digits.group(3));
            // Two digits are read as this century; a year that cannot be right is for the caller to doubt.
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
        var text = Printed.plain(printed);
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

    /**
     * The first day of a period whose year, or month and year, are printed only with its last day, as in {@code 01.11.
     * - 30.11.2026} or {@code 01. - 30.11.2026}. It lies before the last day: {@code 15.12. - 14.01.2027} starts in the
     * year before, {@code 28. - 03.12.2026} in the month before.
     */
    static Optional<LocalDate> dayBefore(String printed, LocalDate end) {
        var day = DAY_WITHOUT_YEAR.matcher(Printed.plain(printed));
        if (!day.matches()) {
            return Optional.empty();
        }
        if (day.group(2) == null) {
            return date(end.getYear(), end.getMonthValue(), number(day.group(1)))
                    .filter(first -> !first.isAfter(end))
                    .or(() -> {
                        var before = YearMonth.from(end).minusMonths(1);
                        return date(before.getYear(), before.getMonthValue(), number(day.group(1)));
                    });
        }
        return date(end.getYear(), number(day.group(2)), number(day.group(1)))
                .filter(first -> !first.isAfter(end))
                .or(() -> date(end.getYear() - 1, number(day.group(2)), number(day.group(1))));
    }

    /**
     * The two days of a period printed as one text, such as {@code 01.11.2026 - 30.11.2026}, {@code vom 01.11. bis
     * 30.11.2026} or {@code Oktober 2026 - Dezember 2026}.
     */
    static Optional<LocalDate[]> period(String printed) {
        var text = BEFORE_A_PERIOD.matcher(Printed.plain(printed)).replaceFirst("");
        // An ISO date has hyphens of its own, so every place the text could be split at is tried.
        var between = BETWEEN.matcher(text);
        while (between.find()) {
            var period = period(text.substring(0, between.start()), text.substring(between.end()));
            if (period.isPresent()) {
                return period;
            }
        }
        return Optional.empty();
    }

    /** The two days of a period printed as its first and its last day, or month. */
    static Optional<LocalDate[]> period(String first, String last) {
        var to = lastDay(last);
        if (to.isEmpty()) {
            return Optional.empty();
        }
        return firstDay(first)
                .or(() ->
                        dayBefore(BEFORE_A_PERIOD.matcher(Printed.plain(first)).replaceFirst(""), to.get()))
                .map(from -> new LocalDate[] {from, to.get()});
    }

    /** The day a period starts on: the day printed, or the first day of the month printed. */
    static Optional<LocalDate> firstDay(String printed) {
        var text = BEFORE_A_PERIOD.matcher(Printed.plain(printed)).replaceFirst("");
        return day(text).or(() -> wholeMonth(text).map(month -> month.atDay(1)));
    }

    /** The day a period ends on: the day printed, or the last day of the month printed. */
    static Optional<LocalDate> lastDay(String printed) {
        return day(printed).or(() -> wholeMonth(printed).map(YearMonth::atEndOfMonth));
    }

    private static Optional<Integer> month(String name) {
        return Optional.ofNullable(MONTHS.get(name.toLowerCase(Locale.ROOT)));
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

    private static Map<String, Integer> months(String... namesPerMonth) {
        var months = new HashMap<String, Integer>();
        for (var month = 0; month < namesPerMonth.length; month++) {
            for (var name : namesPerMonth[month].split(" ")) {
                months.put(name, month + 1);
            }
        }
        return months;
    }
}
