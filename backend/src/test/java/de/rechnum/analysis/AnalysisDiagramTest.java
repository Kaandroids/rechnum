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
 * Keeps the committed pages of the pipelines in step with the steps in the code (#361). Run with
 * {@code -Danalysis.diagram.update=true} to rewrite them.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class AnalysisDiagramTest {

    @Autowired
    private AnalysisPipeline documentPipeline;

    @Autowired
    private AnalysisPipeline accountsPipeline;

    @Test
    void committedPagesMatchTheSteps() throws IOException {
        matches(documentPipeline, Path.of("../docs/flows/analysis.md"));
        matches(accountsPipeline, Path.of("../docs/flows/account-assignment.md"));
    }

    private static void matches(AnalysisPipeline pipeline, Path committed) throws IOException {
        var page = AnalysisDiagram.of(pipeline);

        if (Boolean.getBoolean("analysis.diagram.update")) {
            Files.writeString(committed, page);
        }

        assertThat(committed)
                .as(committed + " is out of date, run " + AnalysisDiagram.UPDATE)
                .hasContent(page);
    }
}
