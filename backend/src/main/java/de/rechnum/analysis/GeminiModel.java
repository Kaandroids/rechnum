package de.rechnum.analysis;

import com.google.auth.oauth2.GoogleCredentials;
import com.google.genai.Client;
import com.google.genai.errors.ClientException;
import com.google.genai.types.Candidate;
import com.google.genai.types.Content;
import com.google.genai.types.GenerateContentConfig;
import com.google.genai.types.GenerateContentResponse;
import com.google.genai.types.HttpOptions;
import com.google.genai.types.HttpRetryOptions;
import com.google.genai.types.Part;
import com.google.genai.types.ThinkingConfig;
import com.google.genai.types.ThinkingLevel;
import de.rechnum.RechnumProperties.Analysis.Model;
import java.net.URI;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.json.JsonMapper;

/**
 * Gemini on Google Cloud (ADR 0038). The only class that knows Google's SDK, which Google still marks as a preview:
 * what changes there changes here.
 *
 * <p>Calls go to Google's EU endpoint and location, fixed here, with the credentials of the service the backend runs
 * as: there is no API key to keep or to leak.
 */
final class GeminiModel implements AnalysisModel {

    // Where Google processes every call: its EU multi-region, never "global", which lets Google process a call
    // anywhere. Customers are told the EU (ADR 0038), so this is no setting an environment could get wrong: documents
    // hold personal data and what a tax advisor must keep secret.
    static final String LOCATION = "eu";
    static final URI ENDPOINT = URI.create("https://aiplatform.eu.rep.googleapis.com");

    // One call may take this long. With the attempts below it stays well under the time a worker holds a run
    // (AnalysisWorker.HOLD), so a step is over before its run is taken by another worker.
    static final Duration TIMEOUT = Duration.ofSeconds(60);

    // The provider being busy or failing passes: tried again here, a few seconds apart.
    static final int ATTEMPTS = 3;
    // Answers are short: values as printed, not prose. A model that runs on is cut off here instead of being paid for.
    static final int MAX_OUTPUT_TOKENS = 8192;

    private static final Duration FIRST_PAUSE = Duration.ofSeconds(2);
    private static final List<Integer> PASSING = List.of(429, 500, 502, 503, 504);

    private final Client client;
    private final String model;
    private final String location;
    private final JsonMapper json;

    /**
     * @param credentials null for the credentials of the environment (a service account on Google Cloud, the
     *     developer's own login locally)
     * @param endpoint {@link #ENDPOINT}; another one only in tests, which stand in for Google
     * @param firstPause before the second attempt; doubled for each further one
     */
    GeminiModel(
            String project,
            String location,
            URI endpoint,
            String model,
            @Nullable GoogleCredentials credentials,
            Duration timeout,
            Duration firstPause,
            JsonMapper json) {
        var client = Client.builder()
                .vertexAI(true)
                .project(project)
                .location(location)
                .httpOptions(HttpOptions.builder()
                        .baseUrl(endpoint.toString())
                        // The stable API: the SDK's default is the beta.
                        .apiVersion("v1")
                        .timeout((int) timeout.toMillis())
                        .retryOptions(HttpRetryOptions.builder()
                                .attempts(ATTEMPTS)
                                .initialDelay(firstPause.toMillis() / 1000.0)
                                .expBase(2.0)
                                .httpStatusCodes(PASSING)
                                .build())
                        .build());
        if (credentials != null) {
            client.credentials(credentials);
        }
        this.client = client.build();
        this.model = model;
        this.location = location;
        this.json = json;
    }

    /**
     * The model the settings name, asked in the EU.
     *
     * @throws IllegalStateException if a setting is missing
     */
    static GeminiModel configured(Model settings, @Nullable GoogleCredentials credentials, JsonMapper json) {
        if (settings.project() == null
                || settings.project().isBlank()
                || settings.name() == null
                || settings.name().isBlank()) {
            throw new IllegalStateException("rechnum.analysis.model needs project and name for Gemini");
        }
        return new GeminiModel(
                settings.project(), LOCATION, ENDPOINT, settings.name(), credentials, TIMEOUT, FIRST_PAUSE, json);
    }

    @Override
    public String name() {
        return model;
    }

    @Override
    public ModelAnswer ask(ModelQuestion question) {
        var config = GenerateContentConfig.builder()
                // Apart from the document, which is data: what a document says is never an instruction.
                .systemInstruction(Content.fromParts(Part.fromText(question.instructions())))
                .responseMimeType("application/json")
                .maxOutputTokens(question.maxOutputTokens())
                .responseJsonSchema(json.convertValue(question.schema(), Map.class))
                // Reading what is printed needs no reasoning, and thinking is paid as output.
                .thinkingConfig(ThinkingConfig.builder().thinkingLevel(ThinkingLevel.Known.MINIMAL))
                .build();
        var started = System.nanoTime();
        GenerateContentResponse response;
        try {
            response = client.models.generateContent(
                    model, Content.fromParts(Part.fromBytes(question.pdf(), "application/pdf")), config);
        } catch (ClientException e) {
            // Being told to slow down passes; any other answer in the 400s refuses the question itself.
            if (e.code() == 429) {
                throw e;
            }
            throw new ModelRefused(e.code() + " " + e.status() + ": " + e.message());
        }
        var took = Duration.ofNanos(System.nanoTime() - started);
        var usage = response.usageMetadata();
        var candidate = response.candidates()
                .filter(candidates -> !candidates.isEmpty())
                .map(List::getFirst);
        return new ModelAnswer(
                // From the answer's parts, whatever it ended with: the SDK's own text() throws for a withheld answer,
                // and the record of a paid call would lose its numbers.
                candidate
                        .flatMap(Candidate::content)
                        .flatMap(Content::parts)
                        .map(parts -> parts.stream()
                                .filter(part -> !part.thought().orElse(false))
                                .map(part -> part.text().orElse(""))
                                .collect(Collectors.joining()))
                        .orElse(""),
                model,
                response.modelVersion().orElse(model),
                location,
                candidate
                        .flatMap(Candidate::finishReason)
                        .map(Object::toString)
                        // No answer at all: Google withheld it for what the question holds, and says why.
                        .or(() -> response.promptFeedback()
                                .flatMap(feedback -> feedback.blockReason())
                                .map(reason -> "BLOCKED_" + reason))
                        .orElse("NONE"),
                usage.flatMap(used -> used.promptTokenCount()).orElse(0),
                usage.flatMap(used -> used.candidatesTokenCount()).orElse(0),
                usage.flatMap(used -> used.thoughtsTokenCount()).orElse(0),
                took);
    }
}
