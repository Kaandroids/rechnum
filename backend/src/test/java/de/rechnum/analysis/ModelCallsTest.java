package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
@ExtendWith(OutputCaptureExtension.class)
class ModelCallsTest {

    private static final byte[] PDF = "%PDF-1.7 Rechnung der Geheim GmbH".getBytes(StandardCharsets.US_ASCII);

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private de.rechnum.tenancy.RowLevelSecurity rowLevelSecurity;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private PlatformTransactionManager transactions;

    @Autowired
    private JsonMapper json;

    @Autowired
    private AnalysisModel configured;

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

    @Test
    void givesTheAnswerAsJsonAndRecordsWhatTheCallTook() {
        var calls = calls(question -> answer("{\"number\": \"RE-2026-11-4711\"}", "STOP"));

        var answer = calls.ask(context, "read", question());

        assertThat(answer.get("number").asString()).isEqualTo("RE-2026-11-4711");
        assertThat(recorded())
                .containsExactly("read call-a v3 schema v2 gemini-3.5-flash-lite gemini-3.5-flash-lite-001 eu STOP"
                        + " in 578 out 24 thinking 3 1632 ms {\"number\": \"RE-2026-11-4711\"} -");
        assertThat(superuser
                        .sql("select tenant_id from analysis_model_calls where run_id = ?")
                        .param(context.runId())
                        .query(UUID.class)
                        .single())
                .isEqualTo(organization);
    }

    // A cut-off answer was paid for like a whole one: it is recorded as it came, and the step fails.
    @Test
    void anAnswerThatDidNotEndAsACompleteOneIsRecordedAndRefused() {
        var calls = calls(question -> answer("{\"number\": \"RE-20", "MAX_TOKENS"));

        assertThatThrownBy(() -> calls.ask(context, "read", question()))
                .isInstanceOf(ModelAnswerUnusable.class)
                // The same answer would come again: the step is not tried again by itself.
                .isInstanceOf(NoUseTryingAgain.class)
                .hasMessage("The answer ended with MAX_TOKENS");
        // Cut off at its most tokens: told apart, so a step whose list may run long can say so (ADR 0052).
        assertThatThrownBy(() -> calls.ask(context, "read", question())).isInstanceOf(ModelAnswerUnusable.CutOff.class);
        assertThatThrownBy(() -> calls(question -> answer("{}", "SAFETY")).ask(context, "read", question()))
                .isNotInstanceOf(ModelAnswerUnusable.CutOff.class)
                .isInstanceOf(ModelAnswerUnusable.class);

        assertThat(recorded()).first().asString().endsWith("{\"number\": \"RE-20 The answer ended with MAX_TOKENS");
    }

    // The failure is logged by its kind only and its message kept with the step: neither may quote the answer, which
    // is the document's content.
    @Test
    void anAnswerThatIsNoJsonObjectIsRefusedWithoutQuotingIt(CapturedOutput output) {
        var notJson = calls(question -> answer("Rechnung der Geheim GmbH", "STOP"));
        var noObject = calls(question -> answer("[\"Geheim GmbH\"]", "STOP"));
        // A key given twice would leave one of its values unseen.
        var twice = calls(question -> answer("{\"1\": \"Geheim GmbH\", \"1\": \"Geheim GmbH\"}", "STOP"));

        assertThatThrownBy(() -> notJson.ask(context, "read", question()))
                .isInstanceOf(ModelAnswerUnusable.class)
                .hasMessage("The answer is no JSON");
        assertThatThrownBy(() -> noObject.ask(context, "read", question()))
                .isInstanceOf(ModelAnswerUnusable.class)
                .hasMessage("The answer is no JSON object");
        assertThatThrownBy(() -> twice.ask(context, "read", question()))
                .isInstanceOf(ModelAnswerUnusable.class)
                .hasMessage("The answer is no JSON");

        assertThat(recorded()).hasSize(3).allMatch(call -> call.contains("The answer is no JSON"));
        assertThat(output).doesNotContain("Geheim GmbH");
    }

    // The provider failing after its attempts: nothing came back, but the call was made and is followed afterwards.
    @Test
    void aCallThatFailedIsRecordedAndFailsTheStep() {
        var calls = calls(question -> {
            throw new IllegalStateException("503 UNAVAILABLE");
        });

        assertThatThrownBy(() -> calls.ask(context, "read", question()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("503 UNAVAILABLE");

        assertThat(recorded())
                .singleElement()
                .asString()
                .startsWith("read call-a v3 schema v2 gemini-3.5-flash-lite - - -")
                .endsWith("- java.lang.IllegalStateException: 503 UNAVAILABLE");
    }

    // A step may ask inside a transaction of its own; the call was paid whatever becomes of that transaction.
    @Test
    void theRecordStaysWhenTheCallersTransactionIsRolledBack() {
        var calls = calls(question -> answer("{\"number\": \"RE-20", "MAX_TOKENS"));

        assertThatThrownBy(() -> transaction.executeWithoutResult(status -> calls.ask(context, "read", question())))
                .isInstanceOf(ModelAnswerUnusable.class);

        assertThat(recorded()).hasSize(1);
    }

    // Recording may fail too, such as the database being away: the call's own failure is the one the step reports.
    @Test
    void aFailureToRecordDoesNotHideWhyTheCallFailed() {
        var calls = calls(question -> {
            throw new IllegalStateException("503 UNAVAILABLE");
        });
        var withoutAPromptToRecord = new ModelQuestion(null, 3, "Read the invoice.", 2, json.readTree("{}"), PDF);

        assertThatThrownBy(() -> calls.ask(context, "read", withoutAPromptToRecord))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("503 UNAVAILABLE")
                .satisfies(failure -> assertThat(failure.getSuppressed()).hasSize(1));
    }

    // The answer is the document's content read back (GDPR): it goes when the document is deleted for good.
    @Test
    void theRecordGoesWithItsDocument() {
        calls(question -> answer("{}", "STOP")).ask(context, "read", question());

        superuser
                .sql("delete from documents where id = ?")
                .param(context.documentId())
                .update();

        assertThat(recorded()).isEmpty();
    }

    // Deleted for good while the model was asked: the answer is given to the step, whose result is dropped anyway,
    // and nothing is kept of a document that is gone.
    @Test
    void nothingIsRecordedForARunThatIsGoneMeanwhile() {
        var calls = calls(question -> {
            superuser
                    .sql("delete from documents where id = ?")
                    .param(context.documentId())
                    .update();
            return answer("{\"number\": \"RE-2026-11-4711\"}", "STOP");
        });

        calls.ask(context, "read", question());

        assertThat(superuser
                        .sql("select count(*) from analysis_model_calls where step = 'read' and run_id = ?")
                        .param(context.runId())
                        .query(Integer.class)
                        .single())
                .isZero();
    }

    // Tests and local development never call Google.
    @Test
    void theModelOfTheTestsIsTheRecordedOne() {
        assertThat(configured).isInstanceOf(RecordedModel.class);
    }

    private ModelCalls calls(Function<ModelQuestion, ModelAnswer> model) {
        return new ModelCalls(
                new AnalysisModel() {
                    @Override
                    public ModelAnswer ask(ModelQuestion question) {
                        return model.apply(question);
                    }

                    @Override
                    public String name() {
                        return "gemini-3.5-flash-lite";
                    }
                },
                jdbc,
                rowLevelSecurity,
                transactions,
                json);
    }

    private static ModelAnswer answer(String text, String finishReason) {
        return new ModelAnswer(
                text,
                "gemini-3.5-flash-lite",
                "gemini-3.5-flash-lite-001",
                "eu",
                finishReason,
                578,
                24,
                3,
                Duration.ofMillis(1632));
    }

    private ModelQuestion question() {
        return new ModelQuestion("call-a", 3, "Read the invoice.", 2, json.readTree("{}"), PDF);
    }

    /** Each call of the run as one line; {@code -} for what was not recorded. */
    private List<String> recorded() {
        return superuser.sql("""
                        select concat_ws(' ', step, prompt, 'v' || prompt_version, 'schema v' || schema_version, model,
                            coalesce(model_version, '-'), coalesce(location, '-'), coalesce(finish_reason, '-'),
                            case when input_tokens is null then null else 'in ' || input_tokens || ' out '
                                || output_tokens || ' thinking ' || thinking_tokens || ' ' || duration_ms || ' ms' end,
                            coalesce(answer, '-'), coalesce(error, '-'))
                        from analysis_model_calls where run_id = ? order by created_at, id""").param(context.runId()).query(String.class).list();
    }
}
