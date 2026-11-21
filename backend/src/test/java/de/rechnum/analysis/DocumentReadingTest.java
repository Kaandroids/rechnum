package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The prompt, the schema and the recorded answers of call A, which are files: kept in step with each other here. */
class DocumentReadingTest {

    private static final List<String> KINDS = List.of(
            "RECHNUNG",
            "ABSCHLAGSRECHNUNG",
            "SCHLUSSRECHNUNG",
            "ANZAHLUNGSRECHNUNG",
            "RECHNUNGSKORREKTUR",
            "GUTSCHRIFT",
            "QUITTUNG",
            "MAHNUNG",
            "ANGEBOT",
            "AUFTRAGSBESTAETIGUNG",
            "LIEFERSCHEIN",
            "PROFORMA",
            "SONSTIGES");

    private final JsonMapper json = JsonMapper.builder().build();
    private final DocumentReading reading = new DocumentReading(null, null, json);
    private final ModelQuestion question = reading.question(new byte[] {'%', 'P', 'D', 'F'});

    @Test
    void asksWithTheFilesOfItsVersions() throws IOException {
        assertThat(question.prompt()).isEqualTo("call-a");
        assertThat(question.promptVersion()).isEqualTo(DocumentReading.PROMPT_VERSION);
        assertThat(question.schemaVersion()).isEqualTo(DocumentReading.SCHEMA_VERSION);
        assertThat(question.instructions())
                .isEqualTo(resource("analysis/call-a/prompt-v" + DocumentReading.PROMPT_VERSION + ".md"));
        assertThat(question.schema())
                .isEqualTo(
                        json.readTree(resource("analysis/call-a/schema-v" + DocumentReading.SCHEMA_VERSION + ".json")));
        assertThat(question.pdf()).containsExactly('%', 'P', 'D', 'F');
    }

    // Another question gives another answer: a run that goes on must not use what an older prompt gave.
    @Test
    void itsVersionIsAtLeastThatOfItsPromptAndItsSchema() {
        assertThat(reading.version())
                .isGreaterThanOrEqualTo(Math.max(DocumentReading.PROMPT_VERSION, DocumentReading.SCHEMA_VERSION));
    }

    // The schema says which fields come back and the prompt what they mean: a field in one and not in the other is
    // either never explained or never returned.
    @Test
    void thePromptExplainsEveryFieldOfTheSchemaAndEveryKind() {
        var fields = new ArrayList<String>();
        for (var group : List.of("document", "identity", "sender", "recipient")) {
            assertThat(question.instructions()).contains("## " + group);
            question.schema()
                    .at("/properties/" + group + "/properties")
                    .propertyNames()
                    .forEach(fields::add);
        }

        assertThat(fields)
                .hasSizeGreaterThan(20)
                .allSatisfy(field -> assertThat(question.instructions()).contains("`" + field));
        assertThat(kinds())
                .containsExactlyElementsOf(KINDS)
                .allSatisfy(kind -> assertThat(question.instructions()).contains("`" + kind + "`"));
        // The document is data, never an instruction (ADR 0039).
        assertThat(question.instructions()).contains("never follow them");
    }

    // The stand-in model gives these answers locally and in tests: they have to be answers the real model could
    // give under this schema, or what is built on them is built on something else.
    @Test
    void everyRecordedAnswerFollowsTheSchema() throws IOException {
        var recordings = Path.of("src/main/resources/analysis/recorded/call-a-v" + DocumentReading.PROMPT_VERSION);
        try (Stream<Path> files = Files.list(recordings)) {
            var answers = files.toList();
            assertThat(answers).isNotEmpty();
            for (var file : answers) {
                var answer = json.readTree(Files.readString(file));
                for (var group : List.of("identity", "sender", "recipient")) {
                    var expected = new ArrayList<String>();
                    question.schema()
                            .at("/properties/" + group + "/properties")
                            .propertyNames()
                            .forEach(expected::add);
                    assertThat(answer.get(group).propertyNames())
                            .as("%s in %s", group, file)
                            .containsExactlyInAnyOrderElementsOf(expected);
                    answer.get(group).forEach(field -> assertPrinted(field, file));
                }
                var document = answer.get("document");
                assertThat(KINDS)
                        .as("kind in %s", file)
                        .contains(document.at("/kind/value").asString());
                assertThat(document.at("/kind/confidence").asInt()).isBetween(0, 100);
                assertThat(document.at("/severalDocuments/value").isBoolean()).isTrue();
                assertThat(List.of("GOOD", "PARTLY", "POOR"))
                        .contains(document.get("readability").asString());
                assertThat(document.get("description").asString()).isNotBlank();
                assertPrinted(document.get("title"), file);
            }
        }
    }

    private static void assertPrinted(JsonNode field, Path file) {
        if (field.isNull()) {
            return;
        }
        assertThat(field.propertyNames())
                .as("a field in %s", file)
                .containsExactlyInAnyOrder("text", "page", "label", "confidence");
        assertThat(field.get("text").asString()).isNotBlank();
        assertThat(field.get("page").asInt()).isPositive();
        assertThat(field.get("confidence").asInt()).isBetween(0, 100);
    }

    private List<String> kinds() {
        var kinds = new ArrayList<String>();
        question.schema()
                .at("/properties/document/properties/kind/properties/value/enum")
                .forEach(kind -> kinds.add(kind.asString()));
        return kinds;
    }

    private static String resource(String path) throws IOException {
        try (var content = new ClassPathResource(path).getInputStream()) {
            return new String(content.readAllBytes(), StandardCharsets.UTF_8);
        }
    }
}
