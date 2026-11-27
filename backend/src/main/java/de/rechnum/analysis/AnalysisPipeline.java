package de.rechnum.analysis;

import java.util.HashSet;
import java.util.List;

/**
 * The steps of a run, in their order, and what a run of them leaves behind when it is done.
 *
 * @param kind which pipeline, as its runs carry it
 */
record AnalysisPipeline(Kind kind, List<AnalysisStep> steps, AnalysisWorker.RunEnd end) {

    AnalysisPipeline {
        steps = List.copyOf(steps);
        var before = new HashSet<String>();
        for (var step : steps) {
            for (var needed : step.description().needs()) {
                if (!before.contains(needed)) {
                    throw new IllegalArgumentException(
                            "Step " + step.id() + " needs " + needed + ", which is no step before it");
                }
            }
            if (!before.add(step.id())) {
                throw new IllegalArgumentException("Two steps share the id " + step.id());
            }
        }
    }

    /** The pipelines there are (ADR 0056); each run is one of them. */
    enum Kind {
        /** Reads a document into an invoice (ADR 0039). */
        DOCUMENT,
        /** Assigns accounts to the positions of a recorded invoice (ADR 0053). */
        ACCOUNTS
    }
}
