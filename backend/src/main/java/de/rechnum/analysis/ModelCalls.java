package de.rechnum.analysis;

import de.rechnum.tenancy.RowLevelSecurity;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * How a step asks the model: every call is recorded with what it took, whether it gave something to use or not (ADR
 * 0039). A call is paid either way, and the record is what a cost or a wrong answer is traced by afterwards.
 */
@Component
class ModelCalls {

    private final AnalysisModel model;
    private final JdbcClient jdbc;
    private final RowLevelSecurity rowLevelSecurity;
    private final TransactionTemplate transaction;
    private final JsonMapper json;

    ModelCalls(
            AnalysisModel model,
            JdbcClient jdbc,
            RowLevelSecurity rowLevelSecurity,
            TransactionTemplate transaction,
            JsonMapper json) {
        this.model = model;
        this.jdbc = jdbc;
        this.rowLevelSecurity = rowLevelSecurity;
        this.transaction = transaction;
        this.json = json;
    }

    /**
     * Asks for the step of the run and gives the answer as JSON.
     *
     * @throws ModelAnswerUnusable if the answer is cut off, withheld or no JSON object
     */
    JsonNode ask(StepContext context, String step, ModelQuestion question) {
        var started = System.nanoTime();
        ModelAnswer answer;
        try {
            answer = model.ask(question);
        } catch (RuntimeException e) {
            // What the provider says about a failure is about the call, not the document: kept as it is.
            record(context, step, question, null, (System.nanoTime() - started) / 1_000_000, String.valueOf(e));
            throw e;
        }
        var unusable = unusable(answer);
        record(context, step, question, answer, answer.took().toMillis(), unusable);
        if (unusable != null) {
            throw new ModelAnswerUnusable(unusable);
        }
        return json.readTree(answer.text());
    }

    private @Nullable String unusable(ModelAnswer answer) {
        if (!ModelAnswer.COMPLETE.equals(answer.finishReason())) {
            return "The answer ended with " + answer.finishReason();
        }
        try {
            return json.readTree(answer.text()).isObject() ? null : "The answer is no JSON object";
        } catch (JacksonException e) {
            // Not its message: it quotes the answer, which is the document's content.
            return "The answer is no JSON";
        }
    }

    // In a transaction of its own, so the record stays when the step fails. From the run's own row: for a run deleted
    // with its document meanwhile nothing is kept.
    private void record(
            StepContext context,
            String step,
            ModelQuestion question,
            @Nullable ModelAnswer answer,
            long durationMillis,
            @Nullable String error) {
        transaction.executeWithoutResult(status -> rowLevelSecurity.inTenant(
                context.organizationId(),
                () -> jdbc.sql("""
                        insert into analysis_model_calls
                            (tenant_id, run_id, step, prompt, prompt_version, schema_version, model, model_version,
                             location, finish_reason, input_tokens, output_tokens, thinking_tokens, duration_ms,
                             answer, error)
                        select tenant_id, id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? from analysis_runs where id = ?""")
                        .params(
                                step,
                                question.prompt(),
                                question.promptVersion(),
                                question.schemaVersion(),
                                answer == null ? model.name() : answer.model(),
                                answer == null ? null : answer.modelVersion(),
                                answer == null ? null : answer.location(),
                                answer == null ? null : answer.finishReason(),
                                answer == null ? null : answer.inputTokens(),
                                answer == null ? null : answer.outputTokens(),
                                answer == null ? null : answer.thinkingTokens(),
                                durationMillis,
                                // A text column takes no zero character.
                                answer == null ? null : answer.text().replace("\u0000", ""),
                                error == null ? null : error.replace("\u0000", ""),
                                context.runId())
                        .update()));
    }
}
