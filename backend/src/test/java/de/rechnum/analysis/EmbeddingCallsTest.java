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
import java.util.function.Function;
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

    // More texts than one call takes: two calls, the vectors in the texts' order, each text said what it is for.
    @Test
    void embedsInCallsGoogleTakesAndRecordsEach() {
        var asked = new ArrayList<List<String>>();
        var texts = IntStream.range(0, Embedding.MOST_PER_CALL + 1)
                .mapToObj(n -> "Position " + n)
                .toList();

        var embedded = calls(part -> {
                    asked.add(part);
                    return new Embedded(
                            part.stream().map(StandInEmbeddings::vector).toList(),
                            "gemini-embedding-2",
                            "eu",
                            part.size() * 3,
                            Duration.ofMillis(120));
                })
                .embed(context, "describe", Embedding.Task.QUERY, texts);

        assertThat(asked).extracting(List::size).containsExactly(Embedding.MOST_PER_CALL, 1);
        assertThat(asked.getFirst().getFirst()).isEqualTo("task: search result | query: Position 0");
        assertThat(embedded.vectors()).hasSize(texts.size());
        assertThat(embedded.vectors().get(250))
                .isEqualTo(StandInEmbeddings.vector("task: search result | query: Position 250"));
        assertThat(embedded.model()).isEqualTo("gemini-embedding-2");
        assertThat(embedded.inputTokens()).isEqualTo(texts.size() * 3);
        assertThat(recorded())
                .containsExactly(
                        "describe QUERY gemini-embedding-2 eu 250 750 120 -",
                        "describe QUERY gemini-embedding-2 eu 1 3 120 -");
    }

    // The provider failing: nothing came back, but the call was made and is followed afterwards.
    @Test
    void aCallThatFailedIsRecordedAndFailsTheStep() {
        var calls = calls(part -> {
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

    private EmbeddingCalls calls(Function<List<String>, Embedded> embed) {
        return new EmbeddingCalls(
                new TextEmbeddings() {
                    @Override
                    public String name() {
                        return StandInEmbeddings.NAME;
                    }

                    @Override
                    public Embedded embed(List<String> texts) {
                        return embed.apply(texts);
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
