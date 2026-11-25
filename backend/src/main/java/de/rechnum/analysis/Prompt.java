package de.rechnum.analysis;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * A prompt and its schema of one version, as the files {@code analysis/<name>/prompt-v<version>.md} and
 * {@code schema-v<version>.json} hold them (ADR 0039). The two share one version: either changes what comes back.
 */
record Prompt(String name, int version, String instructions, JsonNode schema) {

    static Prompt load(String name, int version, JsonMapper json) {
        return new Prompt(
                name,
                version,
                resource(name, "prompt-v" + version + ".md"),
                json.readTree(resource(name, "schema-v" + version + ".json")));
    }

    /** The question about this file, with the prompt's text apart from the document, which is data. */
    ModelQuestion question(byte[] file) {
        return new ModelQuestion(name, version, instructions, version, schema, file);
    }

    private static String resource(String name, String file) {
        try {
            return new ClassPathResource("analysis/" + name + "/" + file).getContentAsString(StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
