package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.google.auth.oauth2.AccessToken;
import com.google.auth.oauth2.GoogleCredentials;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.List;
import java.util.Queue;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

/** The embedding client against a server that stands in for Google's, answering as Google answered on 2026-11-26. */
class GeminiEmbeddingsTest {

    private final JsonMapper json = JsonMapper.builder().build();
    private final Queue<Reply> replies = new ArrayDeque<>();
    private final List<String> requests = Collections.synchronizedList(new ArrayList<>());
    private HttpServer google;

    @BeforeEach
    void start() throws IOException {
        google = HttpServer.create(new InetSocketAddress("localhost", 0), 0);
        google.createContext("/", this::answer);
        google.start();
    }

    @AfterEach
    void stop() {
        google.stop(0);
    }

    @Test
    void embedsEachTextInOneCallInTheirOrder() {
        replies.add(new Reply(200, answer(2, 7)));

        var embedded = embeddings().embed(List.of("HP 305A Toner", "Kopierpapier A4"));

        assertThat(embedded.vectors()).hasSize(2);
        assertThat(embedded.vectors().get(0)).hasSize(Embedding.DIMENSIONS);
        assertThat(embedded.vectors().get(1)[0]).isEqualTo(1.0f);
        assertThat(embedded.model()).isEqualTo("gemini-embedding-2");
        assertThat(embedded.location()).isEqualTo("eu");
        assertThat(embedded.inputTokens()).isEqualTo(7);
        var request =
                json.readTree(requests.getFirst().substring(requests.getFirst().indexOf(' ') + 1));
        assertThat(requests.getFirst())
                .startsWith("/v1/projects/rechnum-test/locations/eu/publishers/google/models/gemini-embedding-2"
                        + ":batchEmbedContents ");
        assertThat(request.at("/requests/1/content/parts/0/text").asString()).isEqualTo("Kopierpapier A4");
        // 1536 numbers, and a text too long refused rather than cut to a part that means something else.
        assertThat(request.at("/requests/0/embedContentConfig/outputDimensionality")
                        .asInt())
                .isEqualTo(1536);
        assertThat(request.at("/requests/0/embedContentConfig/autoTruncate").asBoolean(true))
                .isFalse();
    }

    @Test
    void triesAgainWhenGoogleIsBusy() {
        replies.add(new Reply(503, "{\"error\": {\"code\": 503, \"status\": \"UNAVAILABLE\"}}"));
        replies.add(new Reply(200, single(3)));

        assertThat(embeddings().embed(List.of("Toner")).vectors()).hasSize(1);
        assertThat(requests).hasSize(2);
    }

    @Test
    void aRefusalIsNoUseTryingAgain() {
        replies.add(new Reply(400, """
                {"error": {"code": 400, "message": "The number of requests must be between 1 and 250", \
                "status": "INVALID_ARGUMENT"}}"""));

        assertThatThrownBy(() -> embeddings().embed(List.of("Toner")))
                .isInstanceOf(ModelRefused.class)
                .hasMessageContaining("INVALID_ARGUMENT");
        assertThat(requests).hasSize(1);
    }

    // One text alone goes to its own endpoint, which answers with one vector.
    @Test
    void embedsOneTextAlone() {
        replies.add(new Reply(200, single(2)));

        var embedded = embeddings().embed(List.of("Toner"));

        assertThat(embedded.vectors()).hasSize(1);
        assertThat(embedded.vectors().getFirst()[0]).isEqualTo(0.5f);
        assertThat(embedded.inputTokens()).isEqualTo(2);
    }

    // A vector short of a text would put every one after it on the wrong text.
    @Test
    void anAnswerWithoutAVectorForEachTextIsRefused() {
        replies.add(new Reply(200, answer(1, 3)));

        assertThatThrownBy(() -> embeddings().embed(List.of("Toner", "Papier")))
                .isInstanceOf(ModelAnswerUnusable.class);
    }

    @Test
    void asksWithAsManyTextsAsGoogleTakes() {
        var tooMany = IntStream.range(0, Embedding.MOST_PER_CALL + 1)
                .mapToObj(String::valueOf)
                .toList();

        assertThatThrownBy(() -> embeddings().embed(tooMany)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> embeddings().embed(List.of())).isInstanceOf(IllegalArgumentException.class);
        assertThat(requests).isEmpty();
    }

    private GeminiEmbeddings embeddings() {
        return new GeminiEmbeddings(
                "rechnum-test",
                "eu",
                URI.create("http://localhost:" + google.getAddress().getPort()),
                GoogleCredentials.create(new AccessToken(
                        "token-of-the-service", Date.from(Instant.now().plusSeconds(3600)))),
                Duration.ofSeconds(5),
                Duration.ofMillis(10));
    }

    // As Google answers one text, on its own endpoint (embedContent): one vector, not a list.
    private static String single(int tokens) {
        return "{\"embedding\": {\"values\": [0.5" + ", 0".repeat(Embedding.DIMENSIONS - 1)
                + "]}, \"usageMetadata\": {\"promptTokenCount\": " + tokens + ", \"totalTokenCount\": " + tokens
                + "}}";
    }

    // As Google answers several texts (batchEmbedContents): a vector for each, the n-th one starting with n, and the
    // tokens of the call.
    private static String answer(int vectors, int tokens) {
        var embeddings = IntStream.range(0, vectors)
                .mapToObj(n -> "{\"values\": [" + n
                        + IntStream.range(1, Embedding.DIMENSIONS)
                                .mapToObj(i -> ", 0")
                                .collect(Collectors.joining()) + "]}")
                .collect(Collectors.joining(", "));
        return "{\"embeddings\": [" + embeddings + "], \"usageMetadata\": {\"promptTokenCount\": " + tokens
                + ", \"totalTokenCount\": " + tokens + ", \"trafficType\": \"ON_DEMAND\"}}";
    }

    private void answer(HttpExchange exchange) throws IOException {
        Reply reply;
        synchronized (this) {
            requests.add(exchange.getRequestURI().getPath() + " "
                    + new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            reply = replies.remove();
        }
        var body = reply.body().getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(reply.status(), body.length);
        try (var out = exchange.getResponseBody()) {
            out.write(body);
        }
    }

    private record Reply(int status, String body) {}
}
