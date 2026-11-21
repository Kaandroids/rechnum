package de.rechnum.analysis;

/**
 * The model that reads documents (ADR 0038): one question about one file in, one answer out. The only way the analysis
 * talks to a model, so the pipeline knows no provider's types and a model or provider is changed in one place.
 */
interface AnalysisModel {

    /**
     * Asks once. Passing failures of the provider are tried again inside; what still fails is thrown, and the step that
     * asked fails with it.
     */
    ModelAnswer ask(ModelQuestion question);

    /** The model that is asked, for the record of a call that gave no answer. */
    String name();
}
