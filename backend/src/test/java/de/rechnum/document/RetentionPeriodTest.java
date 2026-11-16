package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import org.junit.jupiter.api.Test;

class RetentionPeriodTest {

    @Test
    void keepsADocumentUntilTheEighthYearAfterItsArrivalHasEndedInGermany() {
        // Arrived in 2026: kept through 2034, until midnight in Germany starting 2035 (UTC+1 in winter).
        assertThat(RetentionPeriod.provisionalEnd(Instant.parse("2026-06-15T10:00:00Z")))
                .isEqualTo(Instant.parse("2034-12-31T23:00:00Z"));
    }

    @Test
    void countsTheYearOfArrivalAsInGermany() {
        // Already 1 January 2027 in Germany, though still 2026 in UTC.
        assertThat(RetentionPeriod.provisionalEnd(Instant.parse("2026-12-31T23:30:00Z")))
                .isEqualTo(Instant.parse("2035-12-31T23:00:00Z"));
        assertThat(RetentionPeriod.provisionalEnd(Instant.parse("2026-12-31T22:59:59Z")))
                .isEqualTo(Instant.parse("2034-12-31T23:00:00Z"));
    }
}
