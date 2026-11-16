package de.rechnum.document;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;

/** How long document originals are kept (ADR 0017, ADR 0030). */
final class RetentionPeriod {

    // § 147 Abs. 4 AO counts in calendar years in Germany: a period ends with the end of a year there, so a retention
    // ends at the start of the following 1 January, German time, never on 31 December itself.
    private static final ZoneId GERMANY = ZoneId.of("Europe/Berlin");

    // Booking vouchers are kept 8 years (§ 147 Abs. 3 AO), counted from the end of the year they belong to.
    private static final int YEARS = 8;

    private RetentionPeriod() {}

    /**
     * Until a document is released its year is not known, so it is kept as if it belonged to the year it arrived in
     * (ADR 0030); the release sets the final end from the voucher's own year.
     */
    static Instant provisionalEnd(Instant arrival) {
        var yearOfArrival = arrival.atZone(GERMANY).getYear();
        return LocalDate.of(yearOfArrival + YEARS + 1, 1, 1)
                .atStartOfDay(GERMANY)
                .toInstant();
    }
}
