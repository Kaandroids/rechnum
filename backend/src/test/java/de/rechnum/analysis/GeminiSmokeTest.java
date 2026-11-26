package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import tools.jackson.databind.json.JsonMapper;

/**
 * Asks the real model and the real embedding model once, by hand: {@code RECHNUM_GEMINI_SMOKE=<project> ./mvnw test
 * -Dtest=GeminiSmokeTest}, with the developer's own login ({@code gcloud auth application-default login}). Never part
 * of a normal run: CI does not call Google, and a call costs money.
 */
@EnabledIfEnvironmentVariable(named = "RECHNUM_GEMINI_SMOKE", matches = ".+")
class GeminiSmokeTest {

    @Test
    void theRealModelAnswersAQuestionAboutAFile() {
        var json = JsonMapper.builder().build();
        var model = new GeminiModel(
                System.getenv("RECHNUM_GEMINI_SMOKE"),
                GeminiModel.LOCATION,
                GeminiModel.ENDPOINT,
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

    // Meaning, not words: a toner is nearer to office supplies than to travel, though it shares no word with either.
    @Test
    void theRealEmbeddingModelPlacesTextsByMeaning() {
        var embeddings = new GeminiEmbeddings(
                System.getenv("RECHNUM_GEMINI_SMOKE"),
                GeminiModel.LOCATION,
                GeminiModel.ENDPOINT,
                null,
                GeminiModel.TIMEOUT,
                Duration.ofSeconds(1));

        var embedded = embeddings.embed(List.of(
                Embedding.Task.QUERY.prefixed("HP 305A Toner schwarz"),
                Embedding.Task.DOCUMENT.prefixed("Bürobedarf"),
                Embedding.Task.DOCUMENT.prefixed("Reisekosten Arbeitnehmer Übernachtung")));

        System.out.println("SMOKE " + embedded.model() + " " + embedded.location() + " " + embedded.inputTokens());
        var toner = embedded.vectors().get(0);
        assertThat(toner).hasSize(Embedding.DIMENSIONS);
        assertThat(cosine(toner, embedded.vectors().get(1)))
                .isGreaterThan(cosine(toner, embedded.vectors().get(2)));
        assertThat(embedded.location()).isEqualTo("eu");
        assertThat(embedded.inputTokens()).isPositive();
    }

    private static double cosine(float[] a, float[] b) {
        var sum = 0.0;
        for (var index = 0; index < a.length; index++) {
            sum += a[index] * b[index];
        }
        return sum;
    }
}
