package de.rechnum.analysis;

import java.util.HashMap;
import java.util.Map;
import tools.jackson.databind.JsonNode;

/**
 * How the account assignment's calls answer for the items they were asked about: one entry each in {@code positions},
 * by the item's {@code id}, counted from 1 (ADR 0053). A position is never left with half an answer.
 */
final class PositionAnswers {

    private PositionAnswers() {}

    /**
     * Each item's entry, by its id.
     *
     * @throws ModelAnswerUnusable if the answer has no list of entries, an entry for an item not asked about or twice,
     *     an id that is no whole number, or no entry for an item
     */
    static Map<Integer, JsonNode> byId(JsonNode answer, int items) {
        if (!answer.path("positions").isArray()) {
            throw new ModelAnswerUnusable("positions is no list");
        }
        var byId = new HashMap<Integer, JsonNode>();
        for (var one : answer.get("positions")) {
            var id = one.path("id");
            if (!id.isIntegralNumber() || id.asInt() < 1 || id.asInt() > items || byId.put(id.asInt(), one) != null) {
                throw new ModelAnswerUnusable("A position answered twice, or one not asked about");
            }
        }
        if (byId.size() != items) {
            throw new ModelAnswerUnusable("A position not answered");
        }
        return byId;
    }
}
