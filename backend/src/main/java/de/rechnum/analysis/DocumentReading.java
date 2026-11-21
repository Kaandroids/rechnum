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
 * Call A (ADR 0039): the model reads what kind of document this is, its number and dates, and who sent it to whom.
 * Every value comes back as printed, with its page, the label next to it and the model's confidence; nothing is decided
 * here. Reading the values as dates and numbers, finding them on the page and judging them is code, in the steps after
 * this one.
 *
 * <p>The prompt and the schema are files under {@code analysis/call-a/}, one per version, so a change shows in review
 * as text and an old answer can be traced to the words that asked for it.
 */
@Component
class DocumentReading implements AnalysisStep {

    static final String PROMPT = "call-a";

    // A change to the prompt or to the schema is a new file with the next number, never an edit of a file that
    // answers were given with.
    static final int PROMPT_VERSION = 1;
    static final int SCHEMA_VERSION = 1;

    // Raised with either of them: another question gives another answer for the same document.
    static final int VERSION = 1;

    private final DocumentFiles files;
    private final ModelCalls model;
    private final String instructions;
    private final JsonNode schema;

    DocumentReading(DocumentFiles files, ModelCalls model, JsonMapper json) {
        this.files = files;
        this.model = model;
        this.instructions = new String(resource("prompt-v" + PROMPT_VERSION + ".md"), StandardCharsets.UTF_8);
        this.schema = json.readTree(resource("schema-v" + SCHEMA_VERSION + ".json"));
    }

    @Override
    public String id() {
        return "read";
    }

    @Override
    public int version() {
        return VERSION;
    }

    @Override
    public StepDescription description() {
        return new StepDescription(
                Kind.AI,
                "Call A: reads the document's kind, its number and dates, sender and recipient, as printed.",
                List.of(),
                List.of(
                        "kind, title, language, readability, short description",
                        "whether the file holds several documents",
                        "number, dates and references",
                        "sender and recipient",
                        "for each value: the text as printed, its page, its label and the model's confidence"));
    }

    @Override
    public Object run(StepContext context) {
        byte[] file;
        try (var content = files.open(context.organizationId(), context.documentId())) {
            file = content.readAllBytes();
        } catch (IOException e) {
            // Cloud Storage not answering may pass: an ordinary failure, tried again.
            throw new UncheckedIOException(e);
        }
        return model.ask(context, id(), question(file));
    }

    ModelQuestion question(byte[] file) {
        return new ModelQuestion(PROMPT, PROMPT_VERSION, instructions, SCHEMA_VERSION, schema, file);
    }

    private static byte[] resource(String name) {
        try (var content = new ClassPathResource("analysis/" + PROMPT + "/" + name).getInputStream()) {
            return content.readAllBytes();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
