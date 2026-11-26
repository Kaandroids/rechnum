package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.tenancy.RowLevelSecurity;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.BiFunction;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.transaction.PlatformTransactionManager;

/** Embedding texts for a step of a run (ADR 0054): in calls Google takes, each recorded, the texts kept nowhere. */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class EmbeddingCallsTest {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private RowLevelSecurity rowLevelSecurity;

    @Autowired
    private PlatformTransactionManager transactions;

    @Autowired
    private EmbeddingCalls configured;

    private UUID organization;
    private StepContext context;

    @BeforeEach
    void aRun() {
        var fixtures = new DocumentFixtures(mvc, superuser);
        organization = fixtures.organization();
        var document =
                fixtures.upload(fixtures.member(organization, "ACCOUNTANT"), "RE.pdf", "%PDF-1.7 " + UUID.randomUUID());
        var run = superuser
                .sql("select id from analysis_runs where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
        context = new StepContext(run, organization, document, Map.of());
    }

    // One call for the step, with the task beside the texts; the vectors in their order.
    @Test
    void embedsInOneCallAndRecordsIt() {
        var asked = new ArrayList<String>();

        var embedded = calls((task, texts) -> {
                    asked.add(task + " " + texts);
                    return new Embedded(
                            texts.stream().map(StandInEmbeddings::vector).toList(),
                            "gemini-embedding-2",
                            "eu",
                            texts.size() * 3,
                            Duration.ofMillis(120));
                })
                .embed(context, "describe", Embedding.Task.QUERY, List.of("Toner", "Papier"));

        assertThat(asked).containsExactly("QUERY [Toner, Papier]");
        assertThat(embedded.vectors().get(1)).isEqualTo(StandInEmbeddings.vector("Papier"));
        assertThat(embedded.model()).isEqualTo("gemini-embedding-2");
        assertThat(recorded()).containsExactly("describe QUERY gemini-embedding-2 eu 2 6 120 -");
    }

    // More than Google takes in one call would be two calls, which may outlast the worker's hold on the run.
    @Test
    void embedsAsManyTextsAsOneCallTakes() {
        var calls = calls((task, texts) -> {
            throw new AssertionError("Not to be asked");
        });
        var tooMany = IntStream.range(0, Embedding.MOST_PER_CALL + 1)
                .mapToObj(String::valueOf)
                .toList();

        assertThatThrownBy(() -> calls.embed(context, "describe", Embedding.Task.QUERY, tooMany))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> calls.embed(context, "describe", Embedding.Task.QUERY, List.of()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(recorded()).isEmpty();
    }

    // A vector short of a text would put every one after it on the wrong text: refused, after the paid call is
    // recorded with what it took.
    @Test
    void anAnswerWithoutAVectorForEachTextIsRecordedAndRefused() {
        var calls = calls((task, texts) -> new Embedded(
                List.of(StandInEmbeddings.vector("Toner")), "gemini-embedding-2", "eu", 5, Duration.ofMillis(80)));

        assertThatThrownBy(() -> calls.embed(context, "describe", Embedding.Task.QUERY, List.of("Toner", "Papier")))
                .isInstanceOf(ModelAnswerUnusable.class);

        assertThat(recorded())
                .containsExactly("describe QUERY gemini-embedding-2 eu 2 5 80 The answer has 1 vectors for 2 texts,"
                        + " or of another length");
    }

    // The provider failing: nothing came back, but the call was made and is followed afterwards.
    @Test
    void aCallThatFailedIsRecordedAndFailsTheStep() {
        var calls = calls((task, texts) -> {
            throw new IllegalStateException("503 UNAVAILABLE");
        });

        assertThatThrownBy(() -> calls.embed(context, "describe", Embedding.Task.DOCUMENT, List.of("Toner")))
                .isInstanceOf(IllegalStateException.class);

        assertThat(recorded())
                .singleElement()
                .asString()
                .startsWith("describe DOCUMENT stand-in - 1 - ")
                .endsWith("java.lang.IllegalStateException: 503 UNAVAILABLE");
    }

    // Locally and in tests, the stand-in: nothing goes to Google.
    @Test
    void theEmbeddingsOfTheTestsAreTheStandIn() {
        var embedded = configured.embed(context, "describe", Embedding.Task.QUERY, List.of("Toner"));

        assertThat(embedded.model()).isEqualTo("stand-in");
        assertThat(superuser
                        .sql("select tenant_id from analysis_embedding_calls where run_id = ?")
                        .param(context.runId())
                        .query(UUID.class)
                        .single())
                .isEqualTo(organization);
    }

    // With its document deleted for good, the record goes too.
    @Test
    void theRecordGoesWithItsDocument() {
        configured.embed(context, "describe", Embedding.Task.QUERY, List.of("Toner"));

        superuser
                .sql("delete from documents where id = ?")
                .param(context.documentId())
                .update();

        assertThat(recorded()).isEmpty();
    }

    private EmbeddingCalls calls(BiFunction<Embedding.Task, List<String>, Embedded> embed) {
        return new EmbeddingCalls(
                new TextEmbeddings() {
                    @Override
                    public String name() {
                        return StandInEmbeddings.NAME;
                    }

                    @Override
                    public Embedded embed(Embedding.Task task, List<String> texts) {
                        return embed.apply(task, texts);
                    }
                },
                jdbc,
                rowLevelSecurity,
                transactions);
    }

    private List<String> recorded() {
        return superuser.sql("""
                        select concat_ws(' ', step, task, model, coalesce(location, '-'), texts,
                            coalesce(input_tokens::text, '-'), duration_ms, coalesce(error, '-'))
                        from analysis_embedding_calls where run_id = ? order by created_at, id""").param(context.runId()).query(String.class).list();
    }
}
