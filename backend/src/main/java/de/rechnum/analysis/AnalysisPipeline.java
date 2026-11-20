package de.rechnum.analysis;

import java.util.HashSet;
import java.util.List;

/** The steps of a run, in their order. */
record AnalysisPipeline(List<AnalysisStep> steps) {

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
}
