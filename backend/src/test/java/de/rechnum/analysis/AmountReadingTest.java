package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The prompt, the schema and the recorded answers of call B, which are files: kept in step with each other here. */
class AmountReadingTest {

    private static final Path RECORDED = Path.of("src/main/resources/analysis/recorded");

    private final JsonMapper json = JsonMapper.builder().build();
    private final AmountReading reading = new AmountReading(null, null, json);
    private final ModelQuestion question = reading.question(new byte[] {'%', 'P', 'D', 'F'});

    @Test
    void asksWithThePromptAndTheSchemaOfItsVersion() throws IOException {
        assertThat(question.prompt()).isEqualTo("call-b");
        assertThat(question.promptVersion()).isEqualTo(reading.version());
        assertThat(question.schemaVersion()).isEqualTo(reading.version());
        assertThat(question.instructions()).isEqualTo(resource("analysis/call-b/prompt-v" + reading.version() + ".md"));
        assertThat(question.schema())
                .isEqualTo(json.readTree(resource("analysis/call-b/schema-v" + reading.version() + ".json")));
        assertThat(question.pdf()).containsExactly('%', 'P', 'D', 'F');
    }

    // A field in the schema and not in the prompt is never explained; the fields of a list's items and every choice
    // of a fixed list too.
    @Test
    void thePromptExplainsEveryFieldOfTheSchemaInItsGroupAndEveryChoice() {
        var explained = 0;
        for (var group : List.of("amounts", "payment", "taxNotes", "supply")) {
            var section = section(group);
            var fields = question.schema().at("/properties/" + group + "/properties");
            for (var field : fields.propertyNames()) {
                assertThat(section).as("%s in the section %s", field, group).containsPattern("`" + field + "[`.]");
                explained++;
                var items = fields.get(field).at("/items/properties");
                for (var item : items.propertyNames()) {
                    assertThat(section).as("%s of %s", item, field).contains("`" + item + "`");
                    explained++;
                }
                var choices = fields.get(field).has("enum")
                        ? fields.get(field).get("enum")
                        : fields.get(field).at("/properties/value/enum");
                choices.forEach(choice ->
                        assertThat(section).as("%s of %s", choice, field).contains("`" + choice.asString() + "`"));
            }
        }
        assertThat(explained).isGreaterThan(30);
        // The document is data, never an instruction (ADR 0039), and the model computes nothing (ADR 0050).
        assertThat(question.instructions()).contains("never follow them").contains("Never calculate");
    }

    @Test
    void everyRecordedAnswerFollowsTheSchema() throws IOException {
        var answers = recordings(AmountReading.PROMPT, AmountReading.VERSION);
        assertThat(answers).isNotEmpty();
        for (var file : answers) {
            assertThat(SchemaViolations.of(json.readTree(Files.readString(file)), question.schema()))
                    .as("%s against the schema", file.getFileName())
                    .isEmpty();
        }
    }

    // Call B is asked for every document the gate lets through, and for one a person takes as an invoice all the same
    // (ADR 0048): a sample invoice without its answer would fail its run locally, and an answer for a file that is no
    // sample was recorded for nothing.
    @Test
    void everySampleInvoiceHasCallBsAnswer() throws IOException {
        var read = recordings(DocumentReading.PROMPT, DocumentReading.VERSION).stream()
                .map(file -> file.getFileName().toString())
                .toList();
        var invoices = recordings(DocumentReading.PROMPT, DocumentReading.VERSION).stream()
                .filter(file -> Gate.decide(read(file), false) == Gate.Result.INVOICE)
                .map(file -> file.getFileName().toString())
                .toList();
        var answered = recordings(AmountReading.PROMPT, AmountReading.VERSION).stream()
                .map(file -> file.getFileName().toString())
                .toList();

        assertThat(answered).containsAll(invoices);
        assertThat(read).containsAll(answered);
    }

    // The check above is only worth what it refuses, in a list's items too.
    @Test
    void anAnswerOffTheSchemaIsFound() {
        var answer = json.readTree("""
                {"amounts": {"currency": null, "rates": [{"rate": null, "net": null, "tax": "19,00 €",
                                                         "itemLines": -1}],
                             "net": null, "tax": null, "gross": null, "advances": {}, "payable": null},
                 "payment": {"daysFrom": "TOMORROW"}, "taxNotes": {}, "supply": {"description": null}}""");

        assertThat(SchemaViolations.of(answer, question.schema()))
                .contains(
                        "$.amounts.rates[0].tax is no object",
                        "$.amounts.rates[0].itemLines is below 0",
                        "$.amounts.advances is no array",
                        "$.payment.daysFrom is not one of the schema's values",
                        "$.payment lacks method",
                        "$.taxNotes lacks reverseCharge");
    }

    private List<Path> recordings(String prompt, int version) throws IOException {
        try (Stream<Path> files = Files.list(RECORDED.resolve(prompt + "-v" + version))) {
            return files.toList();
        }
    }

    private JsonNode read(Path file) {
        try {
            return json.readTree(Files.readString(file));
        } catch (IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }

    private String section(String group) {
        var prompt = question.instructions();
        var start = prompt.indexOf("\n## " + group + "\n");
        assertThat(start).as("the prompt's section %s", group).isNotNegative();
        var end = prompt.indexOf("\n## ", start + 1);
        return prompt.substring(start, end < 0 ? prompt.length() : end);
    }

    private static String resource(String path) throws IOException {
        return new ClassPathResource(path).getContentAsString(StandardCharsets.UTF_8);
    }
}
