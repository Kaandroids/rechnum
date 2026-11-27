package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import org.junit.jupiter.api.Test;

class AnalysisPipelineTest {

    // A run keeps each step's output under its id: two steps with one id would overwrite each other.
    @Test
    void refusesTwoStepsWithTheSameId() {
        assertThatThrownBy(() -> new AnalysisPipeline(
                        AnalysisPipeline.Kind.DOCUMENT,
                        List.of(step("read"), step("inspect"), step("read")),
                        (organization, run, document, given) -> {}))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("read");
    }

    // A step can only be handed what was given before it runs.
    @Test
    void refusesAStepThatNeedsAStepAfterItOrNone() {
        assertThatThrownBy(() -> new AnalysisPipeline(
                        AnalysisPipeline.Kind.DOCUMENT,
                        List.of(step("gate", "read"), step("read")),
                        (organization, run, document, given) -> {}))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("gate needs read");
        assertThatThrownBy(() -> new AnalysisPipeline(
                        AnalysisPipeline.Kind.DOCUMENT,
                        List.of(step("gate", "gate")),
                        (organization, run, document, given) -> {}))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void keepsTheStepsInTheirOrder() {
        var pipeline = new AnalysisPipeline(
                AnalysisPipeline.Kind.DOCUMENT,
                List.of(step("inspect"), step("read", "inspect"), step("gate", "read")),
                (organization, run, document, given) -> {});

        assertThat(pipeline.steps()).extracting(AnalysisStep::id).containsExactly("inspect", "read", "gate");
    }

    private static AnalysisStep step(String id, String... needs) {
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
            public StepDescription description() {
                return new StepDescription(StepDescription.Kind.CODE, "Stands for a step.", List.of(needs), List.of());
            }

            @Override
            public Object run(StepContext context) {
                return List.of();
            }
        };
    }
}
