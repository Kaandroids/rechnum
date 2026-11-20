package de.rechnum.analysis;

import java.util.List;

/** The steps of a run, in their order. */
record AnalysisPipeline(List<AnalysisStep> steps) {

    AnalysisPipeline {
        steps = List.copyOf(steps);
        if (steps.stream().map(AnalysisStep::id).distinct().count() != steps.size()) {
            throw new IllegalArgumentException("Two steps share an id");
        }
    }
}
