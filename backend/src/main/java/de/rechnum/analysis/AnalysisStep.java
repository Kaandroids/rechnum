package de.rechnum.analysis;

import tools.jackson.databind.JsonNode;

/**
 * One step of a run (ADR 0039). A step that calls no AI gives the same output for the same input; one that does keeps
 * the answer in its output, so everything after it can be repeated without calling again.
 */
interface AnalysisStep {

    /** Names the step in its run; never changed once runs carry it. */
    String id();

    /** Raised when the step gives something else for the same input. */
    int version();

    /** What the step is, for the flow's diagram and for what the worker hands it. */
    StepDescription description();

    /**
     * Does the step's work, outside a transaction: a step may take as long as a model's answer.
     *
     * @return what the step gave, kept as JSON and handed to the steps after it that need it
     */
    Object run(StepContext context);

    /**
     * Whether the run is over with this output: it is done, and no later step is worked. For a step that decides
     * whether there is anything left to do, such as the gate; the cases are named in the step's description.
     */
    default boolean endsRun(JsonNode output) {
        return false;
    }
}
