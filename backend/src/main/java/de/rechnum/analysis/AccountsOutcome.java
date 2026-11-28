package de.rechnum.analysis;

import de.rechnum.invoice.PositionAccounts;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * What an account assignment leaves behind (ADR 0053): each position's chosen account, given to the invoice, which
 * takes it only for a position that still stands as the run took it.
 */
@Component
class AccountsOutcome implements AnalysisWorker.RunEnd {

    private final PositionAccounts accounts;
    private final JsonMapper json;

    AccountsOutcome(PositionAccounts accounts, JsonMapper json) {
        this.accounts = accounts;
        this.json = json;
    }

    // A person's change locks the invoice, then stops the run: the end takes them in that order too.
    @Override
    public void hold(UUID organizationId, UUID documentId) {
        accounts.hold(organizationId, documentId);
    }

    @Override
    public void record(UUID organizationId, UUID runId, UUID documentId, Map<String, JsonNode> given) {
        var choices = given.get(AccountChoosing.ID);
        if (choices == null) {
            return;
        }
        var taken = json.treeToValue(given.get("take"), InvoiceTaking.Taken.class);
        var parts = new HashMap<Integer, Map<String, String>>();
        taken.positions().forEach(position -> parts.put(position.place(), position.parts()));
        var keys = new HashMap<Integer, BookingKeying.Keyed>();
        json.treeToValue(given.get(BookingKeying.ID), BookingKeying.Keys.class)
                .positions()
                .forEach(keyed -> keys.put(keyed.place(), keyed));
        var chosen = json.treeToValue(choices, AccountChoosing.Choices.class).positions().stream()
                .map(one -> new PositionAccounts.Chosen(
                        one.place(),
                        parts.get(one.place()),
                        one.account(),
                        one.confidence(),
                        one.reason(),
                        one.outsideCandidates(),
                        one.inChart(),
                        keyOf(keys, one.place()).key(),
                        keyOf(keys, one.place()).doubts()))
                .toList();
        accounts.assign(organizationId, documentId, runId, chosen);
    }

    // The key step keys every position chosen for: one missing is a bug, said as such, not an unexplained failure.
    private static BookingKeying.Keyed keyOf(Map<Integer, BookingKeying.Keyed> keys, int place) {
        var keyed = keys.get(place);
        if (keyed == null) {
            throw new IllegalStateException("No booking key for position " + place);
        }
        return keyed;
    }
}
