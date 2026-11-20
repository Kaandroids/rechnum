package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.TestcontainersConfiguration;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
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
}
