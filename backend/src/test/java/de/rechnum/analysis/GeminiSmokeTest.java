package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import tools.jackson.databind.json.JsonMapper;

/**
 * Asks the real model once, by hand: {@code RECHNUM_GEMINI_SMOKE=<project> ./mvnw test -Dtest=GeminiSmokeTest}, with
 * the developer's own login ({@code gcloud auth application-default login}). Never part of a normal run: CI does not
 * call Google, and a call costs money.
 */
@EnabledIfEnvironmentVariable(named = "RECHNUM_GEMINI_SMOKE", matches = ".+")
class GeminiSmokeTest {

    @Test
    void theRealModelAnswersAQuestionAboutAFile() {
        var json = JsonMapper.builder().build();
        var model = new GeminiModel(
                System.getenv("RECHNUM_GEMINI_SMOKE"),
                "eu",
                URI.create("https://aiplatform.eu.rep.googleapis.com"),
                "gemini-3.5-flash-lite",
                null,
                GeminiModel.TIMEOUT,
                Duration.ofSeconds(1),
                json);

        var answer = model.ask(new ModelQuestion(
                "smoke",
                1,
                "Read the number of the invoice in the document, as printed.",
                1,
                json.readTree("""
                        {"type": "object", "properties": {"number": {"type": "string"}}, "required": ["number"]}"""),
                TestPdfs.withPages(List.of("Rechnung Nr. RE-2026-11-4711 vom 14.11.2026"))));

        System.out.println("SMOKE " + answer);
        assertThat(answer.finishReason()).isEqualTo(ModelAnswer.COMPLETE);
        assertThat(json.readTree(answer.text()).get("number").asString()).isEqualTo("RE-2026-11-4711");
        assertThat(answer.location()).isEqualTo("eu");
        assertThat(answer.inputTokens()).isPositive();
        assertThat(answer.outputTokens()).isPositive();
    }
}
