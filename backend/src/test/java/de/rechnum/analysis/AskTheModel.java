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
 * Asks the real model about one PDF with the prompt of call A, B or C, or describes its positions as the second
 * pipeline does, by hand, and says what came back and what it cost: {@code tools/ask-model.sh <pdf> [--record]
 * [--call-b | --call-c | --describe]}. Never part of a normal run: it calls Google and costs money. Customers'
 * documents are not for it until the contract with Google allows them (ADR 0038, #360).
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
        var questions = switch (System.getProperty("prompt", "call-a")) {
            case "call-b" -> List.of(new AmountReading(null, null, json).question(pdf));
            case "call-c" -> List.of(new PositionReading(null, null, json).question(pdf));
            case "describe" -> describing(RecordedModel.sha256(pdf) + ".json", json);
            default -> List.of(new DocumentReading(null, null, json).question(pdf));
        };
        for (var question : questions) {
            ask(model, question, record, json);
        }
    }

    private static void ask(GeminiModel model, ModelQuestion question, boolean record, JsonMapper json)
            throws java.io.IOException {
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
                    .formatted(
                            question.prompt(),
                            question.promptVersion(),
                            RecordedModel.sha256(question.input().recordingKey())));
            Files.createDirectories(recording.getParent());
            Files.writeString(recording, json.writeValueAsString(read) + "\n");
            System.out.println("ASKED recorded as " + recording);
        }
    }

    /**
     * The describing of a sample's positions as the second pipeline asks it, from the recorded answers of calls A and C
     * in the file of that name: an invoice of the kind call A read, in the direction that kind gives, of an
     * organization without lines of business, which its recording does not depend on.
     */
    static List<ModelQuestion> describing(String file, JsonMapper json) throws java.io.IOException {
        var recorded = Path.of("src/main/resources/analysis/recorded");
        var read = PositionNormalisation.normalise(
                json.readTree(Files.readString(recorded.resolve(PositionReading.PROMPT + "-v" + PositionReading.VERSION)
                        .resolve(file))));
        var positions = read.get("positions");
        var amountsAre = ((Normalised) read.get("amountsAre")).value();
        var taken = new java.util.ArrayList<InvoiceTaking.Position>();
        var place = 0;
        for (var position : (List<?>) positions) {
            var parts = new java.util.TreeMap<String, String>();
            ((java.util.Map<?, ?>) position).forEach((part, value) -> {
                if (value instanceof Normalised normalised && normalised.value() != null) {
                    parts.put((String) part, normalised.value());
                }
            });
            taken.add(new InvoiceTaking.Position(place++, parts));
        }
        var callA = json.readTree(Files.readString(recorded.resolve("call-a-v1").resolve(file)));
        var sender = callA.at("/sender/name/text");
        var kind = callA.at("/document/kind/value").asString(null);
        var invoice = new InvoiceTaking.Taken(
                java.util.UUID.randomUUID(),
                InvoiceTaking.direction(kind),
                kind,
                sender.isString() ? sender.asString() : null,
                null,
                null,
                null,
                null,
                amountsAre,
                new ChartSettings.OrganizationChart(ChartSettings.Chart.SKR03, null),
                new LinesOfBusinessSettings.LinesOfBusiness(List.of(), null),
                false,
                taken);
        var chart = new de.rechnum.chart.StandardCharts(json).skr03();
        var categories = PositionDescribing.categories(chart, InvoiceTaking.direction(kind), kind);
        var describing = new PositionDescribing(null, null, json);
        return PositionDescribing.calls(invoice).stream()
                .map(call -> describing.question(call, invoice, categories))
                .toList();
    }
}
