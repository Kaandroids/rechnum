package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.invoice.PositionAccounts.EarlierChoice;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** Which of a counterparty's earlier choices join a position's candidates (ADR 0053). */
class EarlierChoicesTest {

    private static final UUID DOCUMENT = UUID.randomUUID();

    // One the chart no longer uses takes no place of one it does: the three best it can offer.
    @Test
    void theMostAlikeUsableOnesJoinAtMostThree() {
        var earlier =
                List.of(choice("4980"), choice("4930"), choice("4985"), choice("4940"), choice("4910"), choice("4930"));
        var likeness = Map.of(0, 0.95, 1, 0.93, 2, 0.91, 3, 0.90, 4, 0.70, 5, 0.97);

        assertThat(CandidateSearch.learnt(earlier, likeness, number -> !number.equals("4980")))
                .containsExactly("4930", "4985", "4940");
    }

    private static EarlierChoice choice(String account) {
        return new EarlierChoice(DOCUMENT, "hash", account);
    }
}
