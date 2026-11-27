package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.analysis.StepDescription.Kind;
import java.util.List;
import org.junit.jupiter.api.Test;

class AnalysisDiagramRenderingTest {

    @Test
    void drawsTheStepsInOrderWithTheirKindAndListsWhatTheyNeedAndGive() {
        var page = AnalysisDiagram.of(new AnalysisPipeline(
                AnalysisPipeline.Kind.DOCUMENT,
                List.of(
                        step(
                                "inspect",
                                2,
                                Kind.CODE,
                                "Reads the file's text.",
                                List.of(),
                                List.of("page texts", "page count")),
                        step(
                                "read",
                                1,
                                Kind.AI,
                                "Asks for the \"kind\" | parties.",
                                List.of("inspect"),
                                List.of("kind")),
                        step(
                                "register",
                                3,
                                Kind.EXTERNAL_SERVICE,
                                "Looks the VAT id up.",
                                List.of("inspect", "read"),
                                List.of())),
                (organization, run, document, given) -> {}));

        assertThat(page)
                .contains("queued --> step1\n")
                .contains("step1[\"1 · inspect v2<br/>Reads the file's text.\"]:::code\n")
                .contains("step2[\"2 · read v1<br/>Asks for the #quot;kind#quot; | parties.\"]:::ai\n")
                .contains("step3[\"3 · register v3<br/>Looks the VAT id up.\"]:::service\n")
                .contains("step1 --> step2\n")
                .contains("step2 --> step3\n")
                .contains(
                        "step3 --> done([Run done<br/>the document's invoice is created or updated,<br/>with a person's corrections applied<br/>audit entries")
                .contains("each tried up to 3 times")
                .contains("steps -.->|the document cannot be analysed| refused(")
                .contains("none -.->|its doubt is cleared: kept, or the other file deleted for good| queued\n")
                .contains("queued -.->|the document is put in the trash| cancelled\n")
                .contains("steps -.->|the document is put in the trash| cancelled(")
                .contains("cancelled -.->|the document is restored: a new run| queued\n")
                .contains("failed -.->|a person starts it again: a new run| queued\n")
                .contains(
                        "| 1 | `inspect` | 2 | Code | Reads the file's text. | the document | page texts, page count |\n")
                .contains("| 2 | `read` | 1 | AI | Asks for the \"kind\" \\| parties. | `inspect` | kind |\n")
                .contains(
                        "| 3 | `register` | 3 | Other service | Looks the VAT id up. | `inspect`, `read` | nothing |\n");
    }

    // Where a run is over before its last step: declared by the step, as everything else on the page.
    @Test
    void drawsWhereAStepEndsARun() {
        var ends = new java.util.LinkedHashMap<String, String>();
        ends.put("NOT_AN_INVOICE", "the document is no invoice");
        ends.put("SEVERAL", "several documents | in \"one\" file");
        var gate = new AnalysisStep() {
            @Override
            public String id() {
                return "gate";
            }

            @Override
            public int version() {
                return 1;
            }

            @Override
            public StepDescription description() {
                return new StepDescription(Kind.CODE, "Decides.", List.of(), List.of("the result"), ends);
            }

            @Override
            public Object run(StepContext context) {
                return List.of();
            }
        };

        var page = AnalysisDiagram.of(new AnalysisPipeline(
                AnalysisPipeline.Kind.DOCUMENT,
                List.of(gate, step("amounts", 1, Kind.AI, "Reads the amounts.", List.of(), List.of())),
                (organization, run, document, given) -> {}));

        assertThat(page)
                // In quotes, so a bar or a bracket in the words does not end the label.
                .contains(
                        "step1 -.->|\"the document is no invoice<br/>several documents | in #quot;one#quot; file\"| over1(")
                .doesNotContain("over2");
    }

    // The page is written without being drawn: text that Mermaid or Markdown would read as markup must not break it.
    @Test
    void keepsTextThatLooksLikeMarkupFromBreakingThePage() {
        var page = AnalysisDiagram.of(new AnalysisPipeline(
                AnalysisPipeline.Kind.DOCUMENT,
                List.of(step(
                        "gate",
                        1,
                        Kind.CODE,
                        "Stops when confidence<threshold,\n  see #343; then goes on.",
                        List.of(),
                        List.of("a<b\nor not"))),
                (organization, run, document, given) -> {}));

        assertThat(page)
                .contains("<br/>Stops when confidence#lt;threshold, see #35;343; then goes on.\"]:::code\n")
                .contains(
                        "| Stops when confidence&lt;threshold, see #343; then goes on. | the document | a&lt;b or not |\n");
    }

    @Test
    void saysSoWhenThereAreNoSteps() {
        assertThat(AnalysisDiagram.of(new AnalysisPipeline(
                        AnalysisPipeline.Kind.DOCUMENT, List.of(), (organization, run, document, given) -> {})))
                .contains("queued --> done([Run done])\n")
                .contains("There are no steps yet")
                .doesNotContain("subgraph")
                .doesNotContain("| # |");
    }

    private static AnalysisStep step(
            String id, int version, Kind kind, String does, List<String> needs, List<String> gives) {
        return new AnalysisStep() {
            @Override
            public String id() {
                return id;
            }

            @Override
            public int version() {
                return version;
            }

            @Override
            public StepDescription description() {
                return new StepDescription(kind, does, needs, gives);
            }

            @Override
            public Object run(StepContext context) {
                return List.of();
            }
        };
    }
}
