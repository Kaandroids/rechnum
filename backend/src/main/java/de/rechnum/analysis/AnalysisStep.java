package de.rechnum.analysis;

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
     * Whether the step's output depends on nothing but the outputs it needs. One that reads something else, such as an
     * organization's settings, says no: what it gave in an earlier run is not taken over, and it is worked again.
     */
    default boolean givesTheSameForTheSameInput() {
        return true;
    }

    /**
     * Does the step's work, outside a transaction: a step may take as long as a model's answer.
     *
     * @return what the step gave, kept as JSON and handed to the steps after it that need it
     */
    Object run(StepContext context);
}
