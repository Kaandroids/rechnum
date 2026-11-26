package de.rechnum.analysis;

import com.google.auth.oauth2.GoogleCredentials;
import com.google.genai.Client;
import com.google.genai.errors.ClientException;
import com.google.genai.types.ContentEmbedding;
import com.google.genai.types.EmbedContentConfig;
import com.google.genai.types.EmbedContentResponse;
import com.google.genai.types.HttpOptions;
import com.google.genai.types.HttpRetryOptions;
import java.net.URI;
import java.time.Duration;
import java.util.List;
import org.jspecify.annotations.Nullable;

/**
 * Gemini Embedding 2 on Google Cloud (ADR 0054), asked as {@link GeminiModel} is: in the EU, with the credentials of
 * the environment, passing failures tried again. Like it, the only class that knows Google's SDK for this.
 */
final class GeminiEmbeddings implements TextEmbeddings {

    private static final Duration FIRST_PAUSE = Duration.ofSeconds(2);
    private static final List<Integer> PASSING = List.of(429, 500, 502, 503, 504);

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
        var client = Client.builder()
                .vertexAI(true)
                .project(project)
                .location(location)
                .httpOptions(HttpOptions.builder()
                        .baseUrl(endpoint.toString())
                        .apiVersion("v1")
                        .timeout((int) timeout.toMillis())
                        .retryOptions(HttpRetryOptions.builder()
                                .attempts(GeminiModel.ATTEMPTS)
                                .initialDelay(firstPause.toMillis() / 1000.0)
                                .expBase(2.0)
                                .httpStatusCodes(PASSING)
                                .build())
                        .build());
        if (credentials != null) {
            client.credentials(credentials);
        }
        this.client = client.build();
        this.location = location;
    }

    /** In the EU, in the project the settings name. */
    static GeminiEmbeddings configured(String project) {
        return new GeminiEmbeddings(
                project, GeminiModel.LOCATION, GeminiModel.ENDPOINT, null, GeminiModel.TIMEOUT, FIRST_PAUSE);
    }

    @Override
    public String name() {
        return Embedding.MODEL;
    }

    @Override
    public Embedded embed(List<String> texts) {
        if (texts.isEmpty() || texts.size() > Embedding.MOST_PER_CALL) {
            throw new IllegalArgumentException(
                    "Between 1 and " + Embedding.MOST_PER_CALL + " texts, not " + texts.size());
        }
        var started = System.nanoTime();
        EmbedContentResponse response;
        try {
            response = client.models.embedContent(
                    Embedding.MODEL,
                    texts,
                    EmbedContentConfig.builder()
                            .outputDimensionality(Embedding.DIMENSIONS)
                            // Too long is an error, not a vector of a part of the text that searches for something
                            // else.
                            .autoTruncate(false)
                            .build());
        } catch (ClientException e) {
            if (e.code() == 429) {
                throw e;
            }
            throw new ModelRefused(e.code() + " " + e.status() + ": " + e.message());
        }
        var took = Duration.ofNanos(System.nanoTime() - started);
        var vectors = response.embeddings().orElse(List.of()).stream()
                .map(GeminiEmbeddings::vector)
                .toList();
        if (vectors.size() != texts.size()
                || vectors.stream().anyMatch(vector -> vector.length != Embedding.DIMENSIONS)) {
            throw new ModelAnswerUnusable(
                    "The answer has " + vectors.size() + " vectors for " + texts.size() + " texts, or another length");
        }
        return new Embedded(
                vectors,
                Embedding.MODEL,
                location,
                response.usageMetadata()
                        .flatMap(used -> used.promptTokenCount())
                        .orElse(0),
                took);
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
