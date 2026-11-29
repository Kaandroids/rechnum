package de.rechnum.invoice;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.invoice.AccountAssignment.State;
import java.util.List;
import java.util.Map;
import java.util.Set;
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

    // A booking key the rule could not tell is a doubt of the position too.
    @Test
    void theRulesDoubtOfTheBookingKeyIsTheAccountsToo() {
        var keyed = new PositionAccounts.Chosen(
                0,
                Map.of(),
                "4930",
                90,
                "Grund.",
                false,
                true,
                "501",
                List.of("KEY_REVERSE_CHARGE_KIND"),
                null,
                null,
                List.of(),
                false);

        assertThat(PositionAccounts.doubts(keyed, 70)).containsExactly("KEY_REVERSE_CHARGE_KIND");
    }

    // Checked only once each account is right (ADR 0053, 0062): none with a doubt that stops it, none missing once
    // the assignment ended, and none being chosen still, or waiting for the reading's doubts. An account chosen with
    // little confidence is information only. Without an assignment at all, none is asked.
    @Test
    void anInvoiceNeedsActionWhileAnAccountStopsItIsMissingOrBeingChosen() {
        var fine = account(0, "4930");
        var unsure = new PositionAccounts.PositionAccount(
                1,
                "4930",
                "401",
                50,
                "Grund.",
                List.of("LOW_CONFIDENCE", "OUTSIDE_CANDIDATES"),
                List.of(),
                null,
                List.of(),
                false);
        var unusable = new PositionAccounts.PositionAccount(
                1,
                "4931",
                "401",
                90,
                "Grund.",
                List.of("NOT_IN_CHART"),
                List.of("NOT_IN_CHART"),
                null,
                List.of(),
                false);
        var places = Set.of(0, 1);

        assertThat(PositionAccounts.needAction(List.of(fine, account(1, "4980")), places, State.DONE))
                .isFalse();
        assertThat(PositionAccounts.needAction(List.of(fine, unsure), places, State.DONE))
                .isFalse();
        assertThat(PositionAccounts.needAction(List.of(fine, unusable), places, State.DONE))
                .isTrue();
        assertThat(PositionAccounts.needAction(List.of(fine), places, State.DONE))
                .isTrue();
        assertThat(PositionAccounts.needAction(List.of(fine, account(1, null)), places, State.FAILED))
                .isTrue();
        assertThat(PositionAccounts.needAction(List.of(fine, account(1, "4980")), places, State.RUNNING))
                .isTrue();
        assertThat(PositionAccounts.needAction(List.of(), places, State.WAITING))
                .isTrue();
        assertThat(PositionAccounts.needAction(List.of(), places, State.NONE)).isFalse();
    }

    private static PositionAccounts.PositionAccount account(int place, String account) {
        return new PositionAccounts.PositionAccount(
                place, account, "401", 90, "Grund.", List.of(), List.of(), null, List.of(), false);
    }

    private static PositionAccounts.Chosen chosen(String account, int confidence, boolean outside, boolean inChart) {
        return new PositionAccounts.Chosen(
                0,
                Map.of(),
                account,
                confidence,
                "Grund.",
                outside,
                inChart,
                null,
                List.of(),
                null,
                null,
                List.of(),
                false);
    }
}
