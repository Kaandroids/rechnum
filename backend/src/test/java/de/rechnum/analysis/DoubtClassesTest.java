package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.invoice.Doubts;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

// Every doubt the analysis names is placed as stopping or informing (ADR 0062): a new one fails here until it is.
class DoubtClassesTest {

    @Test
    void everyDoubtTheAnalysisNamesIsPlaced() {
        var named = Stream.of(Assessment.Doubt.values(), Normalised.Doubt.values(), AmountChecks.Failed.values())
                .flatMap(Stream::of)
                .map(Enum::name)
                .toList();

        // Throws for one placed in neither class.
        assertThat(named).allSatisfy(Doubts::stops);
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

    @Test
    void aDoubtPlacedNowhereFailsVisibly() {
        assertThatThrownBy(() -> Doubts.stops("SOMETHING_NEW"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("SOMETHING_NEW");
    }
}
