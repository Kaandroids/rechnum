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
import java.util.Base64;
import java.util.Date;
import java.util.List;
import java.util.Queue;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The client against a server that stands in for Google's: what is sent, what is read back, what is tried again. */
class GeminiModelTest {

    private static final byte[] PDF = "%PDF-1.7 Rechnung RE-2026-11-4711".getBytes(StandardCharsets.US_ASCII);
    private static final String ANSWER = """
            {"candidates": [{"content": {"role": "model", "parts": [{"text": "{\\"number\\": \\"RE-2026-11-4711\\"}"}]},
                             "finishReason": "STOP"}],
             "usageMetadata": {"promptTokenCount": 578, "candidatesTokenCount": 24, "thoughtsTokenCount": 3},
             "modelVersion": "gemini-3.5-flash-lite-001"}""";

    private final JsonMapper json = JsonMapper.builder().build();
    private final Queue<Reply> replies = new ArrayDeque<>();
    private final List<Request> requests = new ArrayList<>();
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
    void sendsTheFileApartFromTheInstructionsAndAsksForJsonFollowingTheSchema() {
        replies.add(new Reply(200, ANSWER));

        model().ask(question());

        var request = requests.getFirst();
        assertThat(request.path())
                .isEqualTo("/v1/projects/rechnum-test/locations/eu/publishers/google/models/"
                        + "gemini-3.5-flash-lite:generateContent");
        assertThat(request.authorization()).isEqualTo("Bearer token-of-the-service");
        var body = json.readTree(request.body());
        // The document is data: it is the only content of the turn, and the instructions are the system's.
        assertThat(body.at("/systemInstruction/parts/0/text").asString()).isEqualTo("Read the invoice's number.");
        assertThat(body.at("/contents").size()).isOne();
        assertThat(body.at("/contents/0/parts").size()).isOne();
        assertThat(body.at("/contents/0/parts/0/inlineData/mimeType").asString())
                .isEqualTo("application/pdf");
        assertThat(Base64.getDecoder()
                        .decode(body.at("/contents/0/parts/0/inlineData/data").asString()))
                .isEqualTo(PDF);
        assertThat(body.at("/generationConfig/responseMimeType").asString()).isEqualTo("application/json");
        assertThat(body.at("/generationConfig/responseJsonSchema"))
                .isEqualTo(question().schema());
        // Reading what is printed needs no reasoning, and thinking is paid as output.
        assertThat(body.at("/generationConfig/thinkingConfig/thinkingLevel").asString())
                .isEqualTo("MINIMAL");
        // A model that runs on is cut off instead of being paid for.
        assertThat(body.at("/generationConfig/maxOutputTokens").asInt()).isEqualTo(GeminiModel.MAX_OUTPUT_TOKENS);
    }

    // A text a step put together goes as text, apart from the instructions as a document does; what it is recorded
    // by is not sent.
    @Test
    void sendsATextApartFromTheInstructions() {
        replies.add(new Reply(200, ANSWER));

        model().ask(new ModelQuestion(
                "sample",
                1,
                "Describe the positions.",
                1,
                question().schema(),
                new ModelQuestion.Input.Text("{\"positions\": [\"Toner\"]}", "recorded by")));

        var body = json.readTree(requests.getFirst().body());
        assertThat(body.at("/systemInstruction/parts/0/text").asString()).isEqualTo("Describe the positions.");
        assertThat(body.at("/contents/0/parts").size()).isOne();
        assertThat(body.at("/contents/0/parts/0/text").asString()).isEqualTo("{\"positions\": [\"Toner\"]}");
        assertThat(body.at("/contents/0/parts/0/inlineData").isMissingNode()).isTrue();
    }

    // A question that needs a longer answer, as call C's list of positions, asks for it.
    @Test
    void asksForTheLongerAnswerAQuestionNeeds() {
        replies.add(new Reply(200, ANSWER));

        model().ask(question().withMaxOutputTokens(32_768));

        assertThat(json.readTree(requests.getFirst().body())
                        .at("/generationConfig/maxOutputTokens")
                        .asInt())
                .isEqualTo(32_768);
    }

    @Test
    void givesTheAnswerWithWhatItTook() {
        replies.add(new Reply(200, ANSWER));

        var answer = model().ask(question());

        assertThat(json.readTree(answer.text()).get("number").asString()).isEqualTo("RE-2026-11-4711");
        assertThat(answer.model()).isEqualTo("gemini-3.5-flash-lite");
        assertThat(answer.modelVersion()).isEqualTo("gemini-3.5-flash-lite-001");
        assertThat(answer.location()).isEqualTo("eu");
        assertThat(answer.finishReason()).isEqualTo("STOP");
        assertThat(answer.inputTokens()).isEqualTo(578);
        assertThat(answer.outputTokens()).isEqualTo(24);
        assertThat(answer.thinkingTokens()).isEqualTo(3);
        assertThat(answer.took()).isPositive();
    }

    // Cut off at the limit of its length: what came is kept for the record, and the reason says it is not complete.
    @Test
    void anAnswerThatWasCutOffSaysSo() {
        replies.add(new Reply(200, """
                {"candidates": [{"content": {"role": "model", "parts": [{"text": "{\\"number\\": \\"RE-20"}]},
                                 "finishReason": "MAX_TOKENS"}]}"""));

        var cutOff = model().ask(question());

        assertThat(cutOff.finishReason()).isEqualTo("MAX_TOKENS");
        assertThat(cutOff.text()).isEqualTo("{\"number\": \"RE-20");
        assertThat(cutOff.inputTokens()).isZero();
        assertThat(cutOff.modelVersion()).isEqualTo("gemini-3.5-flash-lite");
    }

    // Withheld after the model read the document: paid like any answer, so its numbers are kept.
    @Test
    void anAnswerThatWasWithheldSaysWhyAndKeepsWhatItTook() {
        replies.add(new Reply(200, """
                {"candidates": [{"finishReason": "SAFETY"}],
                 "usageMetadata": {"promptTokenCount": 578, "candidatesTokenCount": 0},
                 "modelVersion": "gemini-3.5-flash-lite-001"}"""));
        replies.add(new Reply(200, "{\"promptFeedback\": {\"blockReason\": \"PROHIBITED_CONTENT\"}}"));
        replies.add(new Reply(200, "{}"));

        var withheld = model().ask(question());
        var notEvenRead = model().ask(question());
        var nothing = model().ask(question());

        assertThat(withheld.finishReason()).isEqualTo("SAFETY");
        assertThat(withheld.text()).isEmpty();
        assertThat(withheld.inputTokens()).isEqualTo(578);
        assertThat(withheld.modelVersion()).isEqualTo("gemini-3.5-flash-lite-001");
        assertThat(notEvenRead.finishReason()).isEqualTo("BLOCKED_PROHIBITED_CONTENT");
        assertThat(nothing.finishReason()).isEqualTo("NONE");
    }

    // What the model thought on the way is no part of its answer.
    @Test
    void theAnswerIsItsTextWithoutTheModelsThoughts() {
        replies.add(new Reply(200, """
                {"candidates": [{"content": {"role": "model", "parts": [
                     {"text": "The number stands at the top.", "thought": true},
                     {"text": "{\\"number\\": "}, {"text": "\\"RE-2026-11-4711\\"}"}]},
                   "finishReason": "STOP"}]}"""));

        assertThat(model().ask(question()).text()).isEqualTo("{\"number\": \"RE-2026-11-4711\"}");
    }

    @Test
    void triesAgainWhenGoogleIsBusyOrFails() {
        replies.add(new Reply(429, "{\"error\": {\"code\": 429, \"status\": \"RESOURCE_EXHAUSTED\"}}"));
        replies.add(new Reply(503, "{\"error\": {\"code\": 503, \"status\": \"UNAVAILABLE\"}}"));
        replies.add(new Reply(200, ANSWER));

        var answer = model().ask(question());

        assertThat(answer.finishReason()).isEqualTo("STOP");
        assertThat(requests).hasSize(3);
    }

    @Test
    void givesUpAfterItsAttempts() {
        for (var attempt = 0; attempt < GeminiModel.ATTEMPTS + 1; attempt++) {
            replies.add(new Reply(503, "{\"error\": {\"code\": 503, \"status\": \"UNAVAILABLE\"}}"));
        }

        assertThatThrownBy(() -> model().ask(question())).isInstanceOf(RuntimeException.class);

        assertThat(requests).hasSize(GeminiModel.ATTEMPTS);
    }

    // A question Google refuses is refused again: asking once more is paid for nothing, here and by the step.
    @Test
    void doesNotTryAgainWhatGoogleRefuses() {
        replies.add(new Reply(
                400, "{\"error\": {\"code\": 400, \"status\": \"INVALID_ARGUMENT\", \"message\": \"Unknown field\"}}"));
        replies.add(new Reply(200, ANSWER));

        assertThatThrownBy(() -> model().ask(question()))
                .isInstanceOf(ModelRefused.class)
                .isInstanceOf(NoUseTryingAgain.class)
                .hasMessageContaining("400")
                .hasMessageContaining("INVALID_ARGUMENT");

        assertThat(requests).hasSize(1);
    }

    // Being told to slow down passes: the step may try again later.
    @Test
    void beingToldToSlowDownOnEveryAttemptIsNoRefusal() {
        for (var attempt = 0; attempt < GeminiModel.ATTEMPTS; attempt++) {
            replies.add(new Reply(429, "{\"error\": {\"code\": 429, \"status\": \"RESOURCE_EXHAUSTED\"}}"));
        }

        assertThatThrownBy(() -> model().ask(question()))
                .isInstanceOf(RuntimeException.class)
                .isNotInstanceOf(NoUseTryingAgain.class);

        assertThat(requests).hasSize(GeminiModel.ATTEMPTS);
    }

    @Test
    void doesNotWaitForAnAnswerLongerThanItsTimeout() {
        replies.add(new Reply(200, ANSWER, Duration.ofSeconds(3)));
        var impatient = model(Duration.ofMillis(300));
        var started = System.nanoTime();

        assertThatThrownBy(() -> impatient.ask(question())).isInstanceOf(RuntimeException.class);

        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(3));
    }

    private GeminiModel model() {
        return model(Duration.ofSeconds(5));
    }

    private GeminiModel model(Duration timeout) {
        return new GeminiModel(
                "rechnum-test",
                "eu",
                URI.create("http://localhost:" + google.getAddress().getPort()),
                "gemini-3.5-flash-lite",
                GoogleCredentials.create(new AccessToken(
                        "token-of-the-service", Date.from(Instant.now().plusSeconds(3600)))),
                timeout,
                Duration.ofMillis(10),
                json);
    }

    private ModelQuestion question() {
        JsonNode schema = json.readTree("""
                {"type": "object", "properties": {"number": {"type": "string"}}, "required": ["number"]}""");
        return new ModelQuestion("sample", 1, "Read the invoice's number.", 1, schema, PDF);
    }

    private void answer(HttpExchange exchange) throws IOException {
        Reply reply;
        synchronized (this) {
            requests.add(new Request(
                    exchange.getRequestURI().getPath(),
                    exchange.getRequestHeaders().getFirst("Authorization"),
                    new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8)));
            reply = replies.remove();
        }
        try {
            Thread.sleep(reply.after());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        var body = reply.body().getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(reply.status(), body.length);
        try (var out = exchange.getResponseBody()) {
            out.write(body);
        }
    }

    private record Reply(int status, String body, Duration after) {

        Reply(int status, String body) {
            this(status, body, Duration.ZERO);
        }
    }

    private record Request(String path, String authorization, String body) {}
}
