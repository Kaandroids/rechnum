package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.TestcontainersConfiguration;
import de.rechnum.analysis.StepDescription.Kind;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;

/**
 * Keeps the committed page of the analysis flow in step with the steps in the code (#361). Run with
 * {@code -Danalysis.diagram.update=true} to rewrite it.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class AnalysisDiagramTest {

    private static final Path PAGE = Path.of("../docs/flows/analysis.md");

    @Autowired
    private AnalysisPipeline pipeline;

    @Test
    void committedPageMatchesTheSteps() throws IOException {
        var page = AnalysisDiagram.of(pipeline);

        if (Boolean.getBoolean("analysis.diagram.update")) {
            Files.writeString(PAGE, page);
        }

        assertThat(PAGE)
                .as("docs/flows/analysis.md is out of date, run " + AnalysisDiagram.UPDATE)
                .hasContent(page);
    }

    @Test
    void drawsTheStepsInOrderWithTheirKindAndListsWhatTheyNeedAndGive() {
        var page = AnalysisDiagram.of(new AnalysisPipeline(List.of(
                step("inspect", 2, Kind.CODE, "Reads the file's text.", List.of(), List.of("page texts", "page count")),
                step("read", 1, Kind.AI, "Asks for the \"kind\" | parties.", List.of("inspect"), List.of("kind")),
                step(
                        "register",
                        3,
                        Kind.EXTERNAL_SERVICE,
                        "Looks the VAT id up.",
                        List.of("inspect", "read"),
                        List.of()))));

        assertThat(page)
                .contains("queued --> step1\n")
                .contains("step1[\"1 · inspect v2<br/>Reads the file's text.\"]:::code\n")
                .contains("step2[\"2 · read v1<br/>Asks for the #quot;kind#quot; | parties.\"]:::ai\n")
                .contains("step3[\"3 · register v3<br/>Looks the VAT id up.\"]:::service\n")
                .contains("step1 --> step2\n")
                .contains("step2 --> step3\n")
                .contains("step3 --> done([Run done])\n")
                .contains("each tried up to 3 times")
                .contains(
                        "| 1 | `inspect` | 2 | Code | Reads the file's text. | the document | page texts, page count |\n")
                .contains("| 2 | `read` | 1 | AI | Asks for the \"kind\" \\| parties. | `inspect` | kind |\n")
                .contains(
                        "| 3 | `register` | 3 | Other service | Looks the VAT id up. | `inspect`, `read` | nothing |\n");
    }

    @Test
    void saysSoWhenThereAreNoSteps() {
        assertThat(AnalysisDiagram.of(new AnalysisPipeline(List.of())))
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
