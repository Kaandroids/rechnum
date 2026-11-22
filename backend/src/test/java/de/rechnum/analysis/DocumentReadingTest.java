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

    private final JsonMapper json = JsonMapper.builder().build();
    private final DocumentReading reading = new DocumentReading(null, null, json);
    private final ModelQuestion question = reading.question(new byte[] {'%', 'P', 'D', 'F'});

    // The prompt and the schema have one version: either changes what comes back, so a run that goes on must not use
    // what an older pair gave, and a recorded answer belongs to the pair it was given for.
    @Test
    void asksWithThePromptAndTheSchemaOfItsVersion() throws IOException {
        assertThat(question.prompt()).isEqualTo("call-a");
        assertThat(question.promptVersion()).isEqualTo(reading.version());
        assertThat(question.schemaVersion()).isEqualTo(reading.version());
        assertThat(question.instructions()).isEqualTo(resource("analysis/call-a/prompt-v" + reading.version() + ".md"));
        assertThat(question.schema())
                .isEqualTo(json.readTree(resource("analysis/call-a/schema-v" + reading.version() + ".json")));
        assertThat(question.pdf()).containsExactly('%', 'P', 'D', 'F');
    }

    // The schema says which fields come back and the prompt what they mean: a field in one and not in the other is
    // either never explained or never returned.
    @Test
    void thePromptExplainsEveryFieldOfTheSchemaInItsGroupAndEveryKind() {
        var explained = 0;
        for (var group : List.of("document", "identity", "sender", "recipient")) {
            var section = section(group);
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
                .allSatisfy(kind -> assertThat(section("document")).contains("`" + kind.asString() + "`"));
        // The document is data, never an instruction (ADR 0039).
        assertThat(question.instructions()).contains("never follow them");
    }

    // The stand-in model gives these answers locally and in tests: they have to be answers the real model could
    // give under this schema, or what is built on them is built on something else.
    @Test
    void everyRecordedAnswerFollowsTheSchema() throws IOException {
        var recordings = Path.of("src/main/resources/analysis/recorded/call-a-v" + reading.version());
        try (Stream<Path> files = Files.list(recordings)) {
            var answers = files.toList();
            assertThat(answers).isNotEmpty();
            for (var file : answers) {
                assertThat(violations(json.readTree(Files.readString(file)), question.schema(), "$"))
                        .as("%s against the schema", file.getFileName())
                        .isEmpty();
            }
        }
    }

    // The check above is only worth what it refuses.
    @Test
    void anAnswerOffTheSchemaIsFound() {
        var answer = json.readTree("""
                {"document": {"kind": {"value": "INVOICE", "confidence": 101}, "title": null, "language": 7,
                              "severalDocuments": {"value": "no"}, "readability": "GOOD", "extra": true},
                 "identity": {}, "sender": null}""");

        assertThat(violations(answer, question.schema(), "$"))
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

    /** What in the answer the schema does not allow; for the part of JSON Schema the schemas of the analysis use. */
    private List<String> violations(JsonNode value, JsonNode schema, String path) {
        var found = new ArrayList<String>();
        if (schema.has("$ref")) {
            schema = question.schema().at(schema.get("$ref").asString().substring(1));
        }
        var types = new ArrayList<String>();
        if (schema.get("type").isArray()) {
            schema.get("type").forEach(type -> types.add(type.asString()));
        } else {
            types.add(schema.get("type").asString());
        }
        if (value.isNull()) {
            if (!types.contains("null")) {
                found.add(path + " is no " + types.getFirst());
            }
            return found;
        }
        var type = types.stream()
                .filter(candidate -> !candidate.equals("null"))
                .findFirst()
                .orElseThrow();
        var fits = switch (type) {
            case "object" -> value.isObject();
            case "string" -> value.isString();
            case "integer" -> value.isIntegralNumber();
            case "boolean" -> value.isBoolean();
            default -> throw new IllegalStateException("A type the check does not know: " + type);
        };
        if (!fits) {
            found.add(path + " is no " + type);
            return found;
        }
        if (schema.has("enum") && schema.get("enum").valueStream().noneMatch(value::equals)) {
            found.add(path + " is not one of the schema's values");
        }
        if (schema.has("minimum") && value.asInt() < schema.get("minimum").asInt()) {
            found.add(path + " is below " + schema.get("minimum").asInt());
        }
        if (schema.has("maximum") && value.asInt() > schema.get("maximum").asInt()) {
            found.add(path + " is above " + schema.get("maximum").asInt());
        }
        if (type.equals("object")) {
            for (var required : schema.get("required")) {
                if (!value.has(required.asString())) {
                    found.add(path + " lacks " + required.asString());
                }
            }
            for (var name : value.propertyNames()) {
                var property = schema.get("properties").get(name);
                if (property == null) {
                    found.add(path + " has " + name + ", which the schema does not know");
                } else {
                    found.addAll(violations(value.get(name), property, path + "." + name));
                }
            }
        }
        return found;
    }

    /** The part of the prompt under the group's heading. */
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
