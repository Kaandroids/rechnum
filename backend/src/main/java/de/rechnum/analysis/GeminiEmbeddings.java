package de.rechnum.analysis;

import com.google.auth.oauth2.GoogleCredentials;
import com.google.genai.Client;
import com.google.genai.errors.ClientException;
import com.google.genai.types.ContentEmbedding;
import com.google.genai.types.EmbedContentConfig;
import com.google.genai.types.EmbedContentResponse;
import de.rechnum.RechnumProperties.Analysis.Model;
import java.net.URI;
import java.time.Duration;
import java.util.List;
import org.jspecify.annotations.Nullable;

/**
 * Gemini Embedding 2 on Google Cloud (ADR 0054), with the client {@link GeminiModel} asks with: in the EU, with the
 * credentials of the environment, passing failures tried again.
 */
final class GeminiEmbeddings implements TextEmbeddings {

    private static final Duration FIRST_PAUSE = Duration.ofSeconds(2);

    private final Client client;
    private final String location;

    /**
     * @param credentials null for the credentials of the environment
     * @param endpoint {@link GeminiModel#ENDPOINT}; another one only in tests, which stand in for Google
     */
    GeminiEmbeddings(
            String project,
            String location,
            URI endpoint,
            @Nullable GoogleCredentials credentials,
            Duration timeout,
            Duration firstPause) {
        this.client = GeminiModel.client(project, location, endpoint, credentials, timeout, firstPause);
        this.location = location;
    }

    /**
     * In the EU, in the project the settings name.
     *
     * @param credentials null for the credentials of the environment
     * @throws IllegalStateException if it is missing
     */
    static GeminiEmbeddings configured(Model settings, @Nullable GoogleCredentials credentials) {
        return new GeminiEmbeddings(
                GeminiModel.project(settings),
                GeminiModel.LOCATION,
                GeminiModel.ENDPOINT,
                credentials,
                GeminiModel.TIMEOUT,
                FIRST_PAUSE);
    }

    @Override
    public String name() {
        return Embedding.MODEL;
    }

    @Override
    public Embedded embed(Embedding.Task task, List<String> texts) {
        var started = System.nanoTime();
        EmbedContentResponse response;
        try {
            response = client.models.embedContent(
                    Embedding.MODEL,
                    texts.stream().map(task::prefixed).toList(),
                    EmbedContentConfig.builder()
                            .outputDimensionality(Embedding.DIMENSIONS)
                            // Too long is an error, not a vector of a part of the text that searches for something
                            // else.
                            .autoTruncate(false)
                            .build());
        } catch (ClientException e) {
            throw GeminiModel.failure(e);
        }
        return new Embedded(
                response.embeddings().orElse(List.of()).stream()
                        .map(GeminiEmbeddings::vector)
                        .toList(),
                Embedding.MODEL,
                location,
                response.usageMetadata()
                        .flatMap(used -> used.promptTokenCount())
                        .orElse(null),
                Duration.ofNanos(System.nanoTime() - started));
    }

    private static float[] vector(ContentEmbedding embedding) {
        var values = embedding.values().orElse(List.of());
        var vector = new float[values.size()];
        for (var index = 0; index < vector.length; index++) {
            vector[index] = values.get(index);
        }
        return vector;
    }
}
