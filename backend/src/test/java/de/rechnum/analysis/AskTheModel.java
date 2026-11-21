package de.rechnum.analysis;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.json.JsonMapper;

/**
 * Asks the real model about one PDF with the prompt of call A, by hand, and says what came back and what it cost:
 * {@code tools/ask-model.sh <pdf> [--record]}. Never part of a normal run: it calls Google and costs money. Only for
 * sample documents until the contract allows more (ADR 0038, #360).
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

    @Test
    void ask() throws Exception {
        var json =
                JsonMapper.builder().enable(SerializationFeature.INDENT_OUTPUT).build();
        var pdf = Files.readAllBytes(Path.of(System.getProperty("pdf")));
        var model = new GeminiModel(
                System.getenv("RECHNUM_ASK_PROJECT"),
                GeminiModel.LOCATION,
                GeminiModel.ENDPOINT,
                System.getProperty("model", "gemini-3.5-flash-lite"),
                null,
                GeminiModel.TIMEOUT,
                Duration.ofSeconds(2),
                json);
        var question = new DocumentReading(null, null, json).question(pdf);

        var answer = model.ask(question);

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
        if (Boolean.getBoolean("record")) {
            var recording = Path.of("src/main/resources/analysis/recorded/%s-v%d/%s.json"
                    .formatted(question.prompt(), question.promptVersion(), RecordedModel.sha256(pdf)));
            Files.createDirectories(recording.getParent());
            Files.writeString(recording, json.writeValueAsString(read) + "\n");
            System.out.println("ASKED recorded as " + recording);
        }
    }
}
