package de.rechnum.analysis;

import de.rechnum.analysis.StepDescription.Kind;
import java.util.List;
import java.util.stream.Collectors;

/**
 * Writes {@code docs/flows/analysis.md} from what the steps declare, so the page cannot say something else than the
 * code does (#361). Only {@link AnalysisDiagramTest} uses it, which is why it lives with the tests.
 */
final class AnalysisDiagram {

    static final String UPDATE =
            "./mvnw test -Dtest=AnalysisDiagramTest -Danalysis.diagram.update=true -Djacoco.skip=true";

    private AnalysisDiagram() {}

    static String of(AnalysisPipeline pipeline) {
        var steps = pipeline.steps();
        var page = new StringBuilder();
        page.append("# Analysis\n\n");
        page.append("<!-- Generated from the steps in the code. Do not edit: change the step, then run `")
                .append(UPDATE)
                .append("` in `backend/`. -->\n\n");
        page.append("How a document is analysed (ADR 0039). This page is generated from what the steps declare in ")
                .append("the code; a test fails when it is out of date.\n\n");
        page.append("```mermaid\nflowchart TD\n");
        page.append("    taken([Document taken in]) -->|exact copy of another file| none([No run])\n");
        page.append("    taken --> queued[Run queued<br/>in the document's transaction]\n");
        if (steps.isEmpty()) {
            page.append("    queued --> done([Run done])\n");
        } else {
            page.append("    queued --> ").append(node(1)).append('\n');
            page.append("    subgraph steps [\"Steps, each tried up to ")
                    .append(AnalysisWorker.MAX_ATTEMPTS)
                    .append(" times\"]\n");
            for (var number = 1; number <= steps.size(); number++) {
                var step = steps.get(number - 1);
                page.append("        ")
                        .append(node(number))
                        .append("[\"")
                        .append(number)
                        .append(" · ")
                        .append(label(step.id()))
                        .append(" v")
                        .append(step.version())
                        .append("<br/>")
                        .append(label(step.description().does()))
                        .append("\"]:::")
                        .append(style(step.description().kind()))
                        .append('\n');
                if (number > 1) {
                    page.append("        ")
                            .append(node(number - 1))
                            .append(" --> ")
                            .append(node(number))
                            .append('\n');
                }
            }
            page.append("    end\n");
            page.append("    ").append(node(steps.size())).append(" --> done([Run done])\n");
            page.append("    steps -.->|a step failed on every attempt| failed([Run failed])\n");
            page.append("    classDef code fill:#e7f0ff,stroke:#1e40af,color:#0f1b2d\n");
            page.append("    classDef ai fill:#fff4e5,stroke:#b45309,color:#0f1b2d\n");
            page.append("    classDef service fill:#eaf7ee,stroke:#1b7a3d,color:#0f1b2d\n");
        }
        page.append("```\n\n");
        if (steps.isEmpty()) {
            page.append("There are no steps yet: a run is done as soon as it is worked.\n");
            return page.toString();
        }
        page.append("Blue steps are rules in code, orange steps call a model, green steps call another service.\n\n");
        page.append("| # | Step | Version | Kind | Does | Needs | Gives |\n");
        page.append("|---|------|---------|------|------|-------|-------|\n");
        for (var number = 1; number <= steps.size(); number++) {
            var step = steps.get(number - 1);
            var description = step.description();
            page.append("| ")
                    .append(number)
                    .append(" | `")
                    .append(step.id())
                    .append("` | ")
                    .append(step.version())
                    .append(" | ")
                    .append(name(description.kind()))
                    .append(" | ")
                    .append(cell(description.does()))
                    .append(" | ")
                    .append(listed(
                            description.needs().stream()
                                    .map(id -> "`" + id + "`")
                                    .toList(),
                            "the document"))
                    .append(" | ")
                    .append(listed(
                            description.gives().stream()
                                    .map(AnalysisDiagram::cell)
                                    .toList(),
                            "nothing"))
                    .append(" |\n");
        }
        return page.toString();
    }

    private static String node(int number) {
        return "step" + number;
    }

    private static String style(Kind kind) {
        return switch (kind) {
            case CODE -> "code";
            case AI -> "ai";
            case EXTERNAL_SERVICE -> "service";
        };
    }

    private static String name(Kind kind) {
        return switch (kind) {
            case CODE -> "Code";
            case AI -> "AI";
            case EXTERNAL_SERVICE -> "Other service";
        };
    }

    private static String listed(List<String> parts, String none) {
        return parts.isEmpty() ? none : parts.stream().collect(Collectors.joining(", "));
    }

    // Mermaid ends a label at a quote.
    private static String label(String text) {
        return text.replace("\"", "#quot;");
    }

    // A bar would start a new cell.
    private static String cell(String text) {
        return text.replace("|", "\\|");
    }
}
