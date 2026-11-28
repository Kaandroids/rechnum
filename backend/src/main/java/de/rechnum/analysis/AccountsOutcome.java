package de.rechnum.analysis;

import de.rechnum.invoice.PositionAccounts;
import java.math.BigDecimal;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * What an account assignment leaves behind (ADR 0053): each position's chosen account, given to the invoice, which
 * takes it only for a position that still stands as the run took it, with what "Warum?" shows: the description and the
 * candidates.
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
        var descriptions = new HashMap<Integer, String>();
        json.treeToValue(given.get("describe"), PositionDescribing.Descriptions.class)
                .positions()
                .forEach(described -> descriptions.put(described.place(), described.description()));
        var hashes = new HashMap<Integer, String>();
        json.treeToValue(given.get("embed"), DescriptionEmbedding.Embeddings.class)
                .positions()
                .forEach(embedded -> hashes.put(embedded.place(), embedded.textHash()));
        var candidates = new HashMap<Integer, List<PositionAccounts.Candidate>>();
        json.treeToValue(given.get("candidates"), CandidateSearch.Found.class)
                .positions()
                .forEach(found -> candidates.put(found.place(), shown(found.candidates())));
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
                        keyOf(keys, one.place()).doubts(),
                        descriptions.get(one.place()),
                        hashes.get(one.place()),
                        candidates.getOrDefault(one.place(), List.of()),
                        one.automatic()))
                .toList();
        accounts.assign(organizationId, documentId, runId, chosen);
    }

    // The nearest first, each as a person reads it: in whole percent.
    private static List<PositionAccounts.Candidate> shown(List<CandidateSearch.Candidate> found) {
        return found.stream()
                .sorted(Comparator.comparing(CandidateSearch.Candidate::similarity)
                        .reversed())
                .map(candidate -> new PositionAccounts.Candidate(
                        candidate.number(),
                        candidate.similarity().multiply(BigDecimal.valueOf(100)).intValue(),
                        candidate.source() == CandidateSearch.Source.EARLIER))
                .toList();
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
