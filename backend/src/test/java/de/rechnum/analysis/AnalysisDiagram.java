package de.rechnum.analysis;

import de.rechnum.analysis.StepDescription.Kind;
import java.util.List;
import java.util.stream.Collectors;

/**
 * Writes the page of each pipeline from what its steps declare, {@code docs/flows/analysis.md} and
 * {@code docs/flows/account-assignment.md}, so a page cannot say something else than the code does (#361). Only
 * {@link AnalysisDiagramTest} uses it, which is why it lives with the tests.
 */
final class AnalysisDiagram {

    static final String UPDATE = "./mvnw test -Dtest=AnalysisDiagramTest -Danalysis.diagram.update=true";

    private AnalysisDiagram() {}

    static String of(AnalysisPipeline pipeline) {
        var steps = pipeline.steps();
        var page = new StringBuilder();
        page.append(
                switch (pipeline.kind()) {
                    case DOCUMENT -> "# Analysis\n\n";
                    case ACCOUNTS -> "# Account assignment\n\n";
                });
        page.append("<!-- Generated. Do not edit: change the step, or the frame in AnalysisDiagram, then run `")
                .append(UPDATE)
                .append("` in `backend/`. -->\n\n");
        page.append(
                        switch (pipeline.kind()) {
                            case DOCUMENT -> "How a document is analysed (ADR 0039). ";
                            case ACCOUNTS ->
                                "How the positions of a recorded invoice get their accounts: the second pipeline "
                                        + "(ADR 0053, 0056), whose runs the worker works as a document's. ";
                        })
                .append("The steps, their order and their table are generated from ")
                .append("what the steps declare in the code, and a test fails when they are out of date. The frame ")
                .append("around them (how a run starts, ends and fails) is written by hand in `AnalysisDiagram`.\n\n");
        page.append("```mermaid\nflowchart TD\n");
        if (pipeline.kind() == AnalysisPipeline.Kind.ACCOUNTS) {
            accountsFrame(page, steps);
            page.append("```\n\n");
            return table(page, steps, "the invoice");
        }
        // The frame is written here, not derived: it mirrors AnalysisRuns.on (no run for an exact copy, queued in
        // the document's transaction) AnalysisWorker.failed (a run fails once a step used up its attempts) and
        // AnalysisWorker.refuse (a document that
        // cannot be analysed ends its run at once).
        page.append("    taken([Document taken in]) -->|exact copy of another file| none([No run yet])\n");
        page.append("    none -.->|its doubt is cleared: kept, or the other file deleted for good| queued\n");
        page.append("    taken --> queued[Run queued<br/>in the document's transaction]\n");
        if (steps.isEmpty()) {
            page.append("    queued --> done([Run done])\n");
        } else {
            page.append("    queued --> ").append(node(1)).append('\n');
            subgraph(page, steps);
            // Declared by the steps: where a run is over before its last step.
            for (var number = 1; number <= steps.size(); number++) {
                var ends = steps.get(number - 1).description().ends().values();
                if (!ends.isEmpty()) {
                    page.append("    ")
                            .append(node(number))
                            .append(" -.->|\"")
                            .append(ends.stream().map(AnalysisDiagram::label).collect(Collectors.joining("<br/>")))
                            .append("\"| over")
                            .append(number)
                            .append(
                                    "([Run done<br/>no further step, no invoice<br/>the document asks for action, saying why<br/>audit entry document.analysed])\n");
                }
            }
            // AnalysisOutcome: what the worker writes with the run's end.
            page.append("    ")
                    .append(node(steps.size()))
                    .append(
                            " --> done([Run done<br/>the document's invoice is created or updated,<br/>with a person's corrections applied<br/>audit entries invoice.created or invoice.analysed_again,<br/>and document.analysed, noting a person's decision that let it through])\n");
            // AnalysisOutcome (ADR 0050): the repeat asked once more at the end, as call B may have taken minutes.
            page.append("    ")
                    .append(node(steps.size()))
                    .append(
                            " -.->|\"the organization has this invoice already,<br/>recorded meanwhile by another run\"| endRepeat([Run done<br/>no invoice, the run names the invoice it repeats<br/>the document asks for action, saying why<br/>audit entry document.analysed])\n");
            page.append(
                    "    steps -.->|a step failed on every attempt,<br/>or in a way not worth trying again| failed([Run failed])\n");
            page.append(
                    "    steps -.->|the document cannot be analysed| refused([Run failed for good<br/>no further attempt])\n");
            // AnalysisRuns: a cancelled or failed run is never worked again; a new one is queued.
            page.append(
                    "    steps -.->|the document is put in the trash| cancelled([Run cancelled<br/>what a step gives afterwards is dropped])\n");
            page.append("    queued -.->|the document is put in the trash| cancelled\n");
            page.append("    cancelled -.->|the document is restored: a new run| queued\n");
            page.append("    failed -.->|a person starts it again: a new run| queued\n");
            // AnalysisRuns.takeAsInvoice (ADR 0048): from a stop as no invoice or as a repeat, never several documents.
            page.append(
                    "    stopped([A stop as no invoice<br/>or as a repeat]) -.->|a person takes it as an invoice:<br/>a new run, the decision kept| queued\n");
            // InvoiceEntries (ADR 0049): no run, a person's values judged as corrections of an empty reading.
            page.append(
                    "    failed -.->|a person enters the invoice by hand| entered([Invoice entered by hand<br/>no reading run, audit entry invoice.created<br/>its account assignment may start])\n");
            page.append("    refused -.->|a person enters the invoice by hand| entered\n");
            page.append(
                    "    several([A stop as several documents]) -.->|a person enters the invoice by hand| entered\n");
            page.append("    classDef code fill:#e7f0ff,stroke:#1e40af,color:#0f1b2d\n");
            page.append("    classDef ai fill:#fff4e5,stroke:#b45309,color:#0f1b2d\n");
            page.append("    classDef service fill:#eaf7ee,stroke:#1b7a3d,color:#0f1b2d\n");
        }
        page.append("```\n\n");
        return table(page, steps, "the document");
    }

    private static void subgraph(StringBuilder page, List<AnalysisStep> steps) {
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
    }

    // The frame mirrors AnalysisRuns.on(InvoiceChanged), .on(DocumentRestored) and .assignAgain: when a run is queued,
    // and when one under way is cancelled for a newer one.
    private static void accountsFrame(StringBuilder page, List<AnalysisStep> steps) {
        page.append(
                "    judged([Invoice recorded, judged again with a person's corrections,<br/>continued despite its doubts, checked or its check taken back]) -->|the reading has stopping doubts no one confirmed,<br/>or the invoice is checked| none([No run])\n");
        page.append(
                "    judged -->|its last run had the same kind, positions,<br/>counterparty, tax case, place of its sender,<br/>chart, lines of business and small business| none\n");
        page.append("    judged --> queued[Run queued<br/>in the invoice's transaction]\n");
        page.append(
                "    asked([A person asks for the accounts again,<br/>as after a changed setting: invoice.accounts_assigned_again]) -->|not in the trash, not checked,<br/>no stopping doubt| queued\n");
        page.append("    queued --> ").append(node(1)).append('\n');
        subgraph(page, steps);
        page.append("    ")
                .append(node(steps.size()))
                .append(
                        " --> done([Run done<br/>each position still as it was taken gets its account<br/>and booking key, unless a person chose one for it as it stands,<br/>with the audit entry invoice.accounts_assigned])\n");
        page.append(
                "    steps -.->|a step failed on every attempt,<br/>or in a way not worth trying again| failed([Run failed])\n");
        page.append(
                "    steps -.->|the document is put in the trash, the invoice gets a stopping doubt,<br/>a person changes what the accounts depend on or asks for them again| cancelled([Run cancelled<br/>what a step gives afterwards is dropped])\n");
        page.append("    queued -.->|the same| cancelled\n");
        page.append(
                "    cancelled -.->|the document is restored, the doubt cleared or confirmed, or for what changed or was asked: a new run| queued\n");
        page.append("    classDef code fill:#e7f0ff,stroke:#1e40af,color:#0f1b2d\n");
        page.append("    classDef ai fill:#fff4e5,stroke:#b45309,color:#0f1b2d\n");
        page.append("    classDef service fill:#eaf7ee,stroke:#1b7a3d,color:#0f1b2d\n");
    }

    // @param source what a step that needs no other step works on
    private static String table(StringBuilder page, List<AnalysisStep> steps, String source) {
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
                            source))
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
        return parts.isEmpty() ? none : String.join(", ", parts);
    }

    // Mermaid reads a quote as the label's end, a hash as the start of a character code and angle brackets as a tag.
    private static String label(String text) {
        return oneLine(text)
                .replace("#", "#35;")
                .replace("\"", "#quot;")
                .replace("<", "#lt;")
                .replace(">", "#gt;");
    }

    // A bar would start a new cell, and an angle bracket a tag.
    private static String cell(String text) {
        return oneLine(text).replace("|", "\\|").replace("<", "&lt;");
    }

    // A line break would end the node or the row.
    private static String oneLine(String text) {
        return text.strip().replaceAll("\\s+", " ");
    }
}
