package de.rechnum.document;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;

/** How long document originals are kept (ADR 0017, ADR 0034). */
final class RetentionPeriod {

    // § 147 Abs. 4 AO counts in calendar years in Germany: a period ends with the end of a year there, so a retention
    // ends at the start of the following 1 January, German time, never on 31 December itself.
    private static final ZoneId GERMANY = ZoneId.of("Europe/Berlin");

    // Booking vouchers are kept 8 years (§ 147 Abs. 3 AO), counted from the end of the year they belong to.
    private static final int YEARS = 8;

    private RetentionPeriod() {}

    /**
     * Counted from the year of upload, not the voucher's own (ADR 0034): a voucher exists before it is uploaded, so the
     * period never starts earlier than the law asks.
     */
    static Instant end(Instant upload) {
        var yearOfUpload = upload.atZone(GERMANY).getYear();
        return LocalDate.of(yearOfUpload + YEARS + 1, 1, 1)
                .atStartOfDay(GERMANY)
                .toInstant();
    }
}
