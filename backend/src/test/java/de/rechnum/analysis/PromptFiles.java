package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.stream.Stream;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The files of the model's calls as the tests of call A and call B read them. */
final class PromptFiles {

    private static final Path RECORDED = Path.of("src/main/resources/analysis/recorded");
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private PromptFiles() {}

    /** The part of the prompt under the group's heading. */
    static String section(String instructions, String group) {
        var start = instructions.indexOf("\n## " + group + "\n");
        assertThat(start).as("the prompt's section %s", group).isNotNegative();
        var end = instructions.indexOf("\n## ", start + 1);
        return instructions.substring(start, end < 0 ? instructions.length() : end);
    }

    /** The recorded answers of a prompt's version, one file per sample document. */
    static List<Path> recordings(String prompt, int version) {
        try (Stream<Path> files = Files.list(RECORDED.resolve(prompt + "-v" + version))) {
            return files.toList();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    static JsonNode answer(Path recording) {
        try {
            return JSON.readTree(Files.readString(recording));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    static String resource(String path) {
        try {
            return new ClassPathResource(path).getContentAsString(StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
