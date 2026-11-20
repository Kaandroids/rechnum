package de.rechnum.analysis;

import java.util.Map;
import java.util.UUID;
import tools.jackson.databind.JsonNode;

/**
 * What a step works on.
 *
 * @param outputs what the steps it needs gave, by step id
 */
record StepContext(UUID runId, UUID organizationId, UUID documentId, Map<String, JsonNode> outputs) {

    /**
     * What a step before this one gave.
     *
     * @throws IllegalStateException if this step did not declare that it needs it
     */
    JsonNode output(String step) {
        var output = outputs.get(step);
        if (output == null) {
            throw new IllegalStateException(
                    "The output of " + step + " was asked for by a step that does not declare that it needs it");
        }
        return output;
    }
}
