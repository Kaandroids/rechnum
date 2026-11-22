package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.time.YearMonth;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class PrintedDatesTest {

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
                    16.11.2026          | 2026-11-16
                    6.1.2026            | 2026-01-06
                    06.01.26            | 2026-01-06
                    16. 11. 2026        | 2026-11-16
                    16/11/2026          | 2026-11-16
                    16-11-2026          | 2026-11-16
                    2026-11-16          | 2026-11-16
                    16. November 2026   | 2026-11-16
                    16.November 2026    | 2026-11-16
                    3. März 2026        | 2026-03-03
                    3. Maerz 2026       | 2026-03-03
                    3. Mrz. 2026        | 2026-03-03
                    1. Jänner 2026      | 2026-01-01
                    16. Nov. 2026       | 2026-11-16
                    12. Febr. 2026      | 2026-02-12
                    4. Marz 2026        | 2026-03-04
                    1 septembre 2026    | 2026-09-01
                    12 januari 2026     | 2026-01-12
                    3 marzo 2026        | 2026-03-03
                    16 Dez 2026         | 2026-12-16
                    16 December 2026    | 2026-12-16
                    November 16, 2026   | 2026-11-16
                    Oct 3rd, 2026       | 2026-10-03
                    May 1 2026          | 2026-05-01
                    29.02.2028          | 2028-02-29
                    '  16.11.2026  '    | 2026-11-16
                    16.\u00A0November 2026 | 2026-11-16
                    16.11.2026\u00A0    | 2026-11-16
                    16.\u202F11.\u202F2026 | 2026-11-16
                    """)
    void readsADayInTheNotationsDocumentsUse(String printed, LocalDate day) {
        assertThat(PrintedDates.day(printed)).contains(day);
    }

    // Day first where digits alone do not say, as German documents write it.
    @ParameterizedTest
    @CsvSource({"03.04.2026, 2026-04-03", "03/04/2026, 2026-04-03"})
    void takesTheDayFirst(String printed, LocalDate day) {
        assertThat(PrintedDates.day(printed)).contains(day);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "31.02.2026",
                "29.02.2026",
                "16.13.2026",
                "0.11.2026",
                "16. Movember 2026",
                // A word that starts as a month does is no month.
                "5. Augsburg 2026",
                "3. Marketing 2026",
                "November 2026",
                "16.11.",
                "Rechnungsdatum 16.11.2026",
                "siehe oben",
                "20261116",
                ""
            })
    void whatIsNoDayIsNotRead(String printed) {
        assertThat(PrintedDates.day(printed)).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({
        "November 2026, 2026-11",
        "Nov. 2026, 2026-11",
        "März 2026, 2026-03",
        "11/2026, 2026-11",
        "11.2026, 2026-11",
        "2026-11, 2026-11",
        "Febr. 2026, 2026-02",
        "février 2026, 2026-02",
        "maart 2026, 2026-03"
    })
    void readsAMonthPrintedWithoutADay(String printed, YearMonth month) {
        assertThat(PrintedDates.wholeMonth(printed)).contains(month);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {"13/2026", "0.2026", "Movember 2026", "Marketing 2026", "Maintenance 2026", "16.11.2026", "2026"
            })
    void whatIsNoMonthIsNotRead(String printed) {
        assertThat(PrintedDates.wholeMonth(printed)).isEmpty();
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
                    01.11.2026 - 30.11.2026        | 2026-11-01 | 2026-11-30
                    01.11.2026-30.11.2026          | 2026-11-01 | 2026-11-30
                    01.11.2026 – 30.11.2026        | 2026-11-01 | 2026-11-30
                    01.11.2026 bis 30.11.2026      | 2026-11-01 | 2026-11-30
                    2026-11-01 - 2026-11-30        | 2026-11-01 | 2026-11-30
                    1. November 2026 to 30. November 2026 | 2026-11-01 | 2026-11-30
                    01.11.2026 \u2013 30.11.2026   | 2026-11-01 | 2026-11-30
                    01.11. - 30.11.2026            | 2026-11-01 | 2026-11-30
                    01.-30.11.2026                 | 2026-11-01 | 2026-11-30
                    28.12. - 31.12.2026            | 2026-12-28 | 2026-12-31
                    vom 01.11.2026 bis 30.11.2026  | 2026-11-01 | 2026-11-30
                    01.11.2026 bis zum 30.11.2026  | 2026-11-01 | 2026-11-30
                    Oktober 2026 - Dezember 2026   | 2026-10-01 | 2026-12-31
                    10/2026 - 12/2026              | 2026-10-01 | 2026-12-31
                    Vom 01.11.2026 bis 30.11.2026  | 2026-11-01 | 2026-11-30
                    01.11.2026 BIS 30.11.2026      | 2026-11-01 | 2026-11-30
                    01.11-30.11.2026               | 2026-11-01 | 2026-11-30
                    ab 01.11.2026 bis 30.11.2026   | 2026-11-01 | 2026-11-30
                    15.12. - 14.01.2027            | 2026-12-15 | 2027-01-14
                    28. - 03.12.2026               | 2026-11-28 | 2026-12-03
                    30. - 02.01.2027               | 2026-12-30 | 2027-01-02
                    """)
    void readsAPeriodPrintedAsOneText(String printed, LocalDate from, LocalDate to) {
        assertThat(PrintedDates.period(printed))
                .hasValueSatisfying(period -> assertThat(period).containsExactly(from, to));
    }

    @ParameterizedTest
    @ValueSource(strings = {"01.11.2026", "01.11.2026 - ", "01.11.2026 - Ende", "2026-11-01", "bis auf Weiteres"})
    void whatIsNoPeriodIsNotRead(String printed) {
        assertThat(PrintedDates.period(printed)).isEmpty();
    }
}
