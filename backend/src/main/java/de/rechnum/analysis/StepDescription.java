package de.rechnum.analysis;

import java.util.List;

/**
 * What a step is, declared by the step itself. The flow's diagram ({@code docs/flows/analysis.md}) is generated from
 * it, and the worker hands a step only the outputs it says it needs, so the diagram cannot say something else than the
 * code does.
 *
 * @param does one short sentence for the diagram
 * @param needs the ids of the earlier steps whose outputs the step reads
 * @param gives what its output holds, in a few words each
 */
record StepDescription(Kind kind, String does, List<String> needs, List<String> gives) {

    StepDescription {
        needs = List.copyOf(needs);
        gives = List.copyOf(gives);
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
