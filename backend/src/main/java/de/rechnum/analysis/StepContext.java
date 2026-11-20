package de.rechnum.analysis;

import java.util.Map;
import java.util.UUID;
import tools.jackson.databind.JsonNode;

/**
 * What a step works on.
 *
 * @param outputs what the steps before it gave, by step id
 */
record StepContext(UUID runId, UUID organizationId, UUID documentId, Map<String, JsonNode> outputs) {}
