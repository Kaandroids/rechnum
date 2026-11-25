package de.rechnum.analysis;

import de.rechnum.analysis.StepDescription.Kind;
import de.rechnum.document.DocumentFiles;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Call B (ADR 0050): the model reads the invoice's amounts, its payment and its tax notes, each as printed with its
 * page, label and confidence. It is asked only for a document the gate let through and that repeats no invoice, so a
 * document that gets no invoice costs no second call. Nothing is computed here: what the document leaves out is
 * computed by code, in the steps after this one.
 *
 * <p>The prompt and the schema are files under {@code analysis/call-b/}, one per version, as call A's are.
 */
@Component
class AmountReading implements AnalysisStep {

    static final String PROMPT = "call-b";

    // As call A's: the prompt, the schema, the step and its recorded answers share one version.
    static final int VERSION = 1;

    private final DocumentFiles files;
    private final ModelCalls model;
    private final String instructions;
    private final JsonNode schema;

    AmountReading(DocumentFiles files, ModelCalls model, JsonMapper json) {
        this.files = files;
        this.model = model;
        this.instructions = resource("prompt-v" + VERSION + ".md");
        this.schema = json.readTree(resource("schema-v" + VERSION + ".json"));
    }

    @Override
    public String id() {
        return "amounts";
    }

    @Override
    public int version() {
        return VERSION;
    }

    @Override
    public StepDescription description() {
        return new StepDescription(
                Kind.AI,
                "Call B: reads the amounts, the payment and the tax notes, as printed.",
                List.of(),
                List.of(
                        "currency, net and tax for each VAT rate, totals, advance payments, amount payable",
                        "due date or days, cash discount, payment method, whether paid, IBAN, BIC, reference",
                        "tax notes, such as reverse charge or small business",
                        "a short description of the supply",
                        "for each value: the text as printed, its page, its label and the model's confidence"));
    }

    @Override
    public Object run(StepContext context) {
        return model.ask(context, id(), question(files.read(context.organizationId(), context.documentId())));
    }

    ModelQuestion question(byte[] file) {
        return new ModelQuestion(PROMPT, VERSION, instructions, VERSION, schema, file);
    }

    private static String resource(String name) {
        try {
            return new ClassPathResource("analysis/" + PROMPT + "/" + name).getContentAsString(StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
