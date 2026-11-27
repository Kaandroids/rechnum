package de.rechnum.invoice;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import org.junit.jupiter.api.Test;

/** Why a chosen account is doubtful (ADR 0041, 0053): by the organization's minimum alone. */
class PositionAccountsTest {

    @Test
    void anAccountIsDoubtfulWithoutOneOutsideTheCandidatesOrTheChartOrBelowTheMinimum() {
        assertThat(PositionAccounts.doubts(chosen(null, 0, false, true), 70)).containsExactly("NO_ACCOUNT");
        assertThat(PositionAccounts.doubts(chosen("4930", 70, false, true), 70)).isEmpty();
        assertThat(PositionAccounts.doubts(chosen("4930", 69, false, true), 70)).containsExactly("LOW_CONFIDENCE");
        assertThat(PositionAccounts.doubts(chosen("4931", 90, true, false), 70))
                .containsExactly("OUTSIDE_CANDIDATES", "NOT_IN_CHART");
    }

    private static PositionAccounts.Chosen chosen(String account, int confidence, boolean outside, boolean inChart) {
        return new PositionAccounts.Chosen(0, Map.of(), account, confidence, "Grund.", outside, inChart);
    }
}
