package de.rechnum.analysis;

import de.rechnum.analysis.StepDescription.Kind;
import de.rechnum.document.DocumentFiles;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * Call C (ADR 0052): the model reads the invoice's positions, each item line as printed with its page, label and
 * confidence, and how many the document prints. Asked after call B, so only for a document that gets an invoice.
 * Nothing is computed here: net amounts not printed and the check against call B's sums are code, in the next step.
 *
 * <p>The prompt and the schema are files under {@code analysis/call-c/}, one per version, as calls A and B have them.
 */
@Component
class PositionReading implements AnalysisStep {

    static final String PROMPT = "call-c";

    // As calls A and B: the prompt, the schema, the step and its recorded answers share one version.
    static final int VERSION = 1;

    // A position takes some 250 tokens of answer: a page of values' limit ends after some 30 lines. The most Google
    // gives an answer that is not streamed, enough for the positions rechnum reads (PositionNormalisation.MOST).
    static final int MAX_OUTPUT_TOKENS = 32_768;

    private final DocumentFiles files;
    private final ModelCalls model;
    private final Prompt prompt;

    PositionReading(DocumentFiles files, ModelCalls model, JsonMapper json) {
        this.files = files;
        this.model = model;
        this.prompt = Prompt.load(PROMPT, VERSION, json);
    }

    @Override
    public String id() {
        return "positions";
    }

    @Override
    public int version() {
        return VERSION;
    }

    @Override
    public StepDescription description() {
        return new StepDescription(
                Kind.AI,
                "Call C: reads the positions, each item line as printed.",
                List.of(),
                List.of(
                        "for each item line: description, quantity, unit, unit price, discount, amount, VAT rate",
                        "whether the line amounts are net or gross, and how many lines the document prints",
                        "for each value: the text as printed, its page, its label and the model's confidence"));
    }

    @Override
    public Object run(StepContext context) {
        var file = files.read(context.organizationId(), context.documentId());
        try {
            return model.ask(context, id(), question(file));
        } catch (ModelAnswerUnusable.CutOff more) {
            // More positions than one answer holds: none read, and a person enters them (ADR 0052). The run goes on,
            // as calls A and B were read; the call is recorded, as every call is.
            return CUT_OFF;
        }
    }

    /** What a cut-off answer is taken as: no positions read, and that more are printed. */
    static final Map<String, Object> CUT_OFF =
            Map.of("amountsAre", Map.of("value", "NOT_PRINTED"), "positions", List.of(), "cutOff", true);

    ModelQuestion question(byte[] file) {
        return prompt.question(file).withMaxOutputTokens(MAX_OUTPUT_TOKENS);
    }
}
