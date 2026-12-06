package de.rechnum.analysis;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.chart.StandardCharts;
import de.rechnum.document.DocumentFixtures;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.json.JsonMapper;

/**
 * Records the real model's choice of accounts for the sample documents, by hand: {@code tools/record-choices.sh}. The
 * candidates a choice is asked with come from the vector search in the database, with the stand-in embeddings the tests
 * and local runs use, so each sample goes through the account assignment here, as it does there, up to its candidates;
 * then the real model is asked, as {@link AskTheModel} asks it, and its answer kept where the recorded model finds it.
 * Never part of a normal run: it calls Google and costs money. Only sample documents go to Google.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
@EnabledIfEnvironmentVariable(named = "RECHNUM_RECORD_CHOICES", matches = ".+")
class RecordChoices {

    // Relative to backend/, where the test runs.
    private static final List<Path> SAMPLES =
            List.of(Path.of("../tools/sample-documents/out"), Path.of("src/test/resources/analysis/samples"));

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private AnalysisWorker worker;

    @Autowired
    private AccountChoosing choosing;

    @Autowired
    private StandardCharts standards;

    @Autowired
    private JsonMapper json;

    @Test
    void record() throws Exception {
        var indented =
                JsonMapper.builder().enable(SerializationFeature.INDENT_OUTPUT).build();
        var model = new GeminiModel(
                System.getenv("RECHNUM_RECORD_CHOICES"),
                GeminiModel.LOCATION,
                GeminiModel.ENDPOINT,
                System.getProperty("model", "gemini-3.5-flash-lite"),
                null,
                GeminiModel.TIMEOUT,
                Duration.ofSeconds(2),
                json);
        var accounts = new HashMap<String, AccountChoosing.Account>();
        standards
                .skr03()
                .accounts()
                .forEach(account -> accounts.put(account.number(), AccountChoosing.Account.of(account)));
        var fixtures = new DocumentFixtures(mvc, superuser);
        var seen = new HashSet<String>();
        for (var directory : SAMPLES) {
            if (!Files.isDirectory(directory)) {
                continue;
            }
            List<Path> files;
            try (Stream<Path> listed = Files.list(directory)) {
                files = listed.sorted().toList();
            }
            for (var file : files) {
                var bytes = Files.readAllBytes(file);
                var hash = RecordedModel.sha256(bytes);
                // Only a sample whose positions call C read reaches a choice, and only once.
                if (!seen.add(hash)
                        || !Files.exists(Path.of("src/main/resources/analysis/recorded/%s-v%d/%s.json"
                                .formatted(PositionReading.PROMPT, PositionReading.VERSION, hash)))) {
                    continue;
                }
                // An organization of its own for each: no sample repeats another's invoice.
                var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
                var document = fixtures.upload(accountant, file.getFileName().toString(), bytes);
                worker.work();
                var candidates = output(document, "candidates");
                if (candidates == null) {
                    var runs = superuser
                            .sql("select status from analysis_runs where document_id = ? and pipeline = 'ACCOUNTS'")
                            .param(document)
                            .query(String.class)
                            .list();
                    // A sample not taken as an invoice, such as one in another currency, has no assignment to record.
                    if (runs.isEmpty()) {
                        System.out.printf("SKIPPED %s: no account assignment%n", file.getFileName());
                        continue;
                    }
                    var failed = superuser
                            .sql("""
                                    select s.step || ': ' || coalesce(s.error, '') from analysis_steps s
                                    join analysis_runs r on r.id = s.run_id
                                    where r.document_id = ? and r.pipeline = 'ACCOUNTS' and s.status = 'FAILED'""")
                            .param(document)
                            .query(String.class)
                            .list();
                    // Shown, never skipped unseen: a step before the choice has no recorded answer for the sample.
                    System.out.printf(
                            "SKIPPED %s: the account assignment ended %s before its candidates, %s%n",
                            file.getFileName(),
                            runs,
                            failed.stream()
                                    .map(line -> line.lines().findFirst().orElse(""))
                                    .toList());
                    continue;
                }
                var taken = json.treeToValue(output(document, "take"), InvoiceTaking.Taken.class);
                var described = json.treeToValue(output(document, "describe"), PositionDescribing.Descriptions.class);
                var found = json.treeToValue(candidates, CandidateSearch.Found.class);
                for (var call : AccountChoosing.calls(taken, described, found, accounts)) {
                    var question = choosing.question(call, taken);
                    var answer = model.ask(question);
                    if (!ModelAnswer.COMPLETE.equals(answer.finishReason())) {
                        throw new IllegalStateException(file + ": the answer ended with " + answer.finishReason());
                    }
                    var read = json.readTree(answer.text());
                    // Checked as the run checks it: an answer the run would refuse is not recorded.
                    var chosen = AccountChoosing.chosen(read, call);
                    var key = RecordedModel.sha256(question.input().recordingKey());
                    var recording = Path.of("src/main/resources/analysis/recorded/%s-v%d/%s.json"
                            .formatted(question.prompt(), question.promptVersion(), key));
                    Files.createDirectories(recording.getParent());
                    Files.writeString(recording, indented.writeValueAsString(read) + "\n");
                    System.out.printf(
                            "RECORDED %s: %d positions, %d without an account%s, %d tokens in, %d out, as %s%n",
                            file.getFileName(),
                            call.items().size(),
                            chosen.stream().filter(one -> one.account() == null).count(),
                            before(question, key, call),
                            answer.inputTokens(),
                            answer.outputTokens(),
                            recording);
                }
            }
        }
    }

    /**
     * What the version before chose for the same call, to see what a new version changes: how many of its positions it
     * gave no account, and, as version 2 still could, an account none of their candidates.
     */
    private String before(ModelQuestion question, String key, AccountChoosing.Call call) throws Exception {
        var file = Path.of("src/main/resources/analysis/recorded/%s-v%d/%s.json"
                .formatted(question.prompt(), question.promptVersion() - 1, key));
        if (!Files.exists(file)) {
            return "";
        }
        var answers = json.readTree(Files.readString(file)).path("positions");
        var without = 0;
        var outside = 0;
        for (var index = 0; index < call.items().size(); index++) {
            var id = String.valueOf(index + 1);
            var one = answers.isArray()
                    ? answers.valueStream()
                            .filter(entry -> entry.path("id").asString().equals(id))
                            .findFirst()
                            .orElse(null)
                    : answers.get(id);
            if (one == null || one.path("account").isNull()) {
                without++;
            } else if (call.items().get(index).candidates().stream()
                    .noneMatch(candidate -> candidate
                            .account()
                            .number()
                            .equals(one.path("account").asString()))) {
                outside++;
            }
        }
        return " (before: %d without, %d outside the candidates)".formatted(without, outside);
    }

    private JsonNode output(UUID document, String step) {
        return superuser
                .sql("""
                        select s.output from analysis_steps s join analysis_runs r on r.id = s.run_id
                        where r.document_id = ? and r.pipeline = 'ACCOUNTS' and s.step = ? and s.status = 'DONE'
                        order by r.created_at desc, r.id desc limit 1""")
                .params(document, step)
                .query(String.class)
                .optional()
                .map(json::readTree)
                .orElse(null);
    }
}
