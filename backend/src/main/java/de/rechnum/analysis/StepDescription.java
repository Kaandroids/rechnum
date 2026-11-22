package de.rechnum.analysis;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import tools.jackson.databind.JsonNode;

/**
 * What a step is, declared by the step itself. The flow's diagram ({@code docs/flows/analysis.md}) is generated from
 * it, and the worker hands a step only the outputs it says it needs, so the diagram cannot say something else than the
 * code does.
 *
 * @param does one short sentence for the diagram
 * @param needs the ids of the earlier steps whose outputs the step reads
 * @param gives what its output holds, in a few words each
 * @param ends the results with which the run is over after this step and no later step is worked, each with a few words
 *     for the diagram; empty for a step after which a run always goes on. A step that can end a run gives an object
 *     whose {@code result} is one of these or another value. The worker ends the run by this declaration alone, so what
 *     the diagram shows is what happens
 */
record StepDescription(Kind kind, String does, List<String> needs, List<String> gives, Map<String, String> ends) {

    StepDescription {
        needs = List.copyOf(needs);
        gives = List.copyOf(gives);
        // In the order they were declared, for the diagram.
        ends = Collections.unmodifiableMap(new LinkedHashMap<>(ends));
    }

    /** A step after which a run always goes on. */
    StepDescription(Kind kind, String does, List<String> needs, List<String> gives) {
        this(kind, does, needs, gives, Map.of());
    }

    /** Whether the run is over with this output of the step. */
    boolean endsRunWith(JsonNode output) {
        return ends.containsKey(output.path("result").asString(""));
    }

    /**
     * How a step gets its result: this decides its cost, its speed and whether the same input gives the same output.
     */
    enum Kind {
        /** Rules and calculations in rechnum's own code. */
        CODE,
        /** A call to a model. */
        AI,
        /** A call to another service. */
        EXTERNAL_SERVICE
    }
}
