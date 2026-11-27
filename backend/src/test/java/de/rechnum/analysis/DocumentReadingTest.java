package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

/** The prompt, the schema and the recorded answers of call A, which are files: kept in step with each other here. */
class DocumentReadingTest {

    private final JsonMapper json = JsonMapper.builder().build();
    private final DocumentReading reading = new DocumentReading(null, null, json);
    private final ModelQuestion question = reading.question(new byte[] {'%', 'P', 'D', 'F'});

    // The prompt and the schema have one version: either changes what comes back, so a run that goes on must not use
    // what an older pair gave, and a recorded answer belongs to the pair it was given for.
    @Test
    void asksWithThePromptAndTheSchemaOfItsVersion() {
        assertThat(question.prompt()).isEqualTo("call-a");
        assertThat(question.promptVersion()).isEqualTo(reading.version());
        assertThat(question.schemaVersion()).isEqualTo(reading.version());
        assertThat(question.instructions())
                .isEqualTo(PromptFiles.resource("analysis/call-a/prompt-v" + reading.version() + ".md"));
        assertThat(question.schema())
                .isEqualTo(
                        json.readTree(PromptFiles.resource("analysis/call-a/schema-v" + reading.version() + ".json")));
        assertThat(question.input())
                .isInstanceOfSatisfying(
                        ModelQuestion.Input.Pdf.class,
                        pdf -> assertThat(pdf.file()).containsExactly('%', 'P', 'D', 'F'));
    }

    // The schema says which fields come back and the prompt what they mean: a field in one and not in the other is
    // either never explained or never returned.
    @Test
    void thePromptExplainsEveryFieldOfTheSchemaInItsGroupAndEveryKind() {
        var explained = 0;
        for (var group : List.of("document", "identity", "sender", "recipient")) {
            var section = PromptFiles.section(question.instructions(), group);
            for (var field :
                    question.schema().at("/properties/" + group + "/properties").propertyNames()) {
                assertThat(section)
                        .as("%s in the prompt's section %s", field, group)
                        .containsPattern("`" + field + "[`.]");
                explained++;
            }
        }
        assertThat(explained).isGreaterThan(20);
        var kinds = question.schema().at("/properties/document/properties/kind/properties/value/enum");
        assertThat(kinds)
                .hasSizeGreaterThan(10)
                .allSatisfy(kind -> assertThat(PromptFiles.section(question.instructions(), "document"))
                        .contains("`" + kind.asString() + "`"));
        // The document is data, never an instruction (ADR 0039).
        assertThat(question.instructions()).contains("never follow them");
    }

    // The stand-in model gives these answers locally and in tests: they have to be answers the real model could
    // give under this schema, or what is built on them is built on something else.
    @Test
    void everyRecordedAnswerFollowsTheSchema() {
        var answers = PromptFiles.recordings(DocumentReading.PROMPT, reading.version());
        assertThat(answers).isNotEmpty();
        for (var file : answers) {
            assertThat(SchemaViolations.of(PromptFiles.answer(file), question.schema()))
                    .as("%s against the schema", file.getFileName())
                    .isEmpty();
        }
    }

    // The check above is only worth what it refuses.
    @Test
    void anAnswerOffTheSchemaIsFound() {
        var answer = json.readTree("""
                {"document": {"kind": {"value": "INVOICE", "confidence": 101}, "title": null, "language": 7,
                              "severalDocuments": {"value": "no"}, "readability": "GOOD", "extra": true},
                 "identity": {}, "sender": null}""");

        assertThat(SchemaViolations.of(answer, question.schema()))
                .contains(
                        "$.document.kind.value is not one of the schema's values",
                        "$.document.kind.confidence is above 100",
                        "$.document.language is no string",
                        "$.document.severalDocuments.value is no boolean",
                        "$.document.severalDocuments lacks confidence",
                        "$.document lacks description",
                        "$.document has extra, which the schema does not know",
                        "$.identity lacks invoiceNumber",
                        "$.sender is no object",
                        "$ lacks recipient");
    }
}
