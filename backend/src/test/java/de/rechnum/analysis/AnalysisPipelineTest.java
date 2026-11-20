package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import org.junit.jupiter.api.Test;

class AnalysisPipelineTest {

    // A run keeps each step's output under its id: two steps with one id would overwrite each other.
    @Test
    void refusesTwoStepsWithTheSameId() {
        assertThatThrownBy(() -> new AnalysisPipeline(List.of(step("read"), step("inspect"), step("read"))))
                .isInstanceOf(IllegalArgumentException.class);
    }

    private static AnalysisStep step(String id) {
        return new AnalysisStep() {
            @Override
            public String id() {
                return id;
            }

            @Override
            public int version() {
                return 1;
            }

            @Override
            public Object run(StepContext context) {
                return List.of();
            }
        };
    }
}
