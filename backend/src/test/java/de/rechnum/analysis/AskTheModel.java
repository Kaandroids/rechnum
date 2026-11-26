package de.rechnum.analysis;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.json.JsonMapper;

/**
 * Asks the real model about one PDF with the prompt of call A or call B, by hand, and says what came back and what it
 * cost: {@code tools/ask-model.sh <pdf> [--record] [--call-b]}. Never part of a normal run: it calls Google and costs
 * money. Customers' documents are not for it until the contract with Google allows them (ADR 0038, #360).
 *
 * <p>With {@code --record} the answer is kept as the recorded answer for that file, which the stand-in model gives
 * locally, in tests and in CI.
 */
@EnabledIfEnvironmentVariable(named = "RECHNUM_ASK_PROJECT", matches = ".+")
class AskTheModel {

    // US dollars per million tokens of gemini-3.5-flash-lite, from Google's price list on 2026-11-20. Thinking is
    // paid as output. For an estimate only: the bill is Google's.
    private static final double PER_MILLION_IN = 0.30;
    private static final double PER_MILLION_OUT = 2.50;

    // Relative to backend/, where the test runs.
    private static final List<Path> SAMPLES =
            List.of(Path.of("../tools/sample-documents/out"), Path.of("src/test/resources/analysis/samples"));

    private static Path real(Path directory) {
        try {
            return directory.toRealPath();
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }

    @Test
    void ask() throws Exception {
        var json =
                JsonMapper.builder().enable(SerializationFeature.INDENT_OUTPUT).build();
        var file = Path.of(System.getProperty("pdf")).toRealPath();
        var record = Boolean.getBoolean("record");
        // A recorded answer lands in the repository and in the application: only for the generated sample documents,
        // never for a real one, whose answer holds what it prints.
        if (record
                && SAMPLES.stream().filter(Files::isDirectory).noneMatch(samples -> file.startsWith(real(samples)))) {
            throw new IllegalArgumentException(
                    "Only a sample document's answer is recorded: a file under " + SAMPLES + ", not " + file);
        }
        var pdf = Files.readAllBytes(file);
        var model = new GeminiModel(
                System.getenv("RECHNUM_ASK_PROJECT"),
                GeminiModel.LOCATION,
                GeminiModel.ENDPOINT,
                System.getProperty("model", "gemini-3.5-flash-lite"),
                null,
                GeminiModel.TIMEOUT,
                Duration.ofSeconds(2),
                json);
        var question = switch (System.getProperty("prompt", "call-a")) {
            case "call-b" -> new AmountReading(null, null, json).question(pdf);
            case "call-c" -> new PositionReading(null, null, json).question(pdf);
            default -> new DocumentReading(null, null, json).question(pdf);
        };

        var answer = model.ask(question);

        if (!ModelAnswer.COMPLETE.equals(answer.finishReason())) {
            // Nothing to print as an answer, and nothing to record: the stand-in would give it as a complete one.
            throw new IllegalStateException("The answer ended with " + answer.finishReason());
        }
        var read = json.readTree(answer.text());
        System.out.println("ANSWER " + json.writeValueAsString(read).replace("\n", "\nANSWER "));
        System.out.printf(
                "ASKED %s (%s) in %s: %s, %d tokens in, %d out, %d thinking, %d ms, about %.4f US cents%n",
                answer.model(),
                answer.modelVersion(),
                answer.location(),
                answer.finishReason(),
                answer.inputTokens(),
                answer.outputTokens(),
                answer.thinkingTokens(),
                answer.took().toMillis(),
                (answer.inputTokens() * PER_MILLION_IN
                                + (answer.outputTokens() + answer.thinkingTokens()) * PER_MILLION_OUT)
                        / 10_000);
        if (record) {
            var recording = Path.of("src/main/resources/analysis/recorded/%s-v%d/%s.json"
                    .formatted(question.prompt(), question.promptVersion(), RecordedModel.sha256(pdf)));
            Files.createDirectories(recording.getParent());
            Files.writeString(recording, json.writeValueAsString(read) + "\n");
            System.out.println("ASKED recorded as " + recording);
        }
    }
}
