package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.invoice.AccountDoubt;
import de.rechnum.invoice.Doubts;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

// Every doubt the analysis and the accounts name is placed as stopping or informing (ADR 0062): a new one fails here
// until it is.
class DoubtClassesTest {

    @Test
    void everyDoubtTheCodeNamesIsPlaced() {
        var named = Stream.of(
                        Assessment.Doubt.values(),
                        Normalised.Doubt.values(),
                        AmountChecks.Failed.values(),
                        AccountDoubt.values())
                .flatMap(Stream::of)
                .map(Enum::name)
                .toList();

        assertThat(named)
                .allSatisfy(doubt -> assertThat(Doubts.STOPPING.contains(doubt) || Doubts.INFORMING.contains(doubt))
                        .as(doubt + " is placed")
                        .isTrue());
        // And no class holds a doubt no code names any more.
        assertThat(Stream.concat(Doubts.STOPPING.stream(), Doubts.INFORMING.stream()))
                .allSatisfy(doubt -> assertThat(named).contains(doubt));
    }

    @Test
    void theProductOwnersDecisionHolds() {
        assertThat(Doubts.stopping(List.of(
                        "REQUIRED_MISSING",
                        "NOT_A_DATE",
                        "NET_AND_TAX_ARE_NOT_GROSS",
                        "POSITIONS_CUT_OFF",
                        "PAGE_WITHOUT_TEXT",
                        "NO_ACCOUNT",
                        "LOW_CONFIDENCE",
                        "NOT_ON_THE_DOCUMENT",
                        "IBAN_CHECK_DIGITS",
                        "VAT_ID_CHECK_DIGIT",
                        "AFTER_THE_DOCUMENT_ARRIVED",
                        "UNKNOWN_RATE",
                        "OUTSIDE_CANDIDATES",
                        "KEY_RATE_ASSUMED")))
                .containsExactly(
                        "REQUIRED_MISSING",
                        "NOT_A_DATE",
                        "NET_AND_TAX_ARE_NOT_GROSS",
                        "POSITIONS_CUT_OFF",
                        "PAGE_WITHOUT_TEXT",
                        "NO_ACCOUNT");
    }

    // A code stored before it was renamed: a person looks at the invoice rather than no one being able to open it.
    @Test
    void aDoubtNoLongerKnownStops() {
        assertThat(Doubts.stops("SOMETHING_NEW")).isTrue();
    }
}
