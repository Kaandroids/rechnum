package de.rechnum.analysis;

import de.rechnum.tenancy.RowLevelSecurity;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.JacksonException;
import tools.jackson.core.StreamReadFeature;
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
            PlatformTransactionManager transactions,
            JsonMapper json) {
        this.model = model;
        this.jdbc = jdbc;
        this.rowLevelSecurity = rowLevelSecurity;
        // Its own transaction, whatever the caller is in: the record of a paid call stays when the step fails.
        this.transaction = new TransactionTemplate(transactions);
        this.transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        this.json = json;
    }

    /**
     * Asks for the step of the run and gives the answer as JSON.
     *
     * @throws ModelAnswerUnusable if the answer is cut off, withheld or no JSON object
     */
    // As Google names an answer that reached its most tokens.
    private static final String CUT_OFF = "MAX_TOKENS";

    JsonNode ask(StepContext context, String step, ModelQuestion question) {
        var started = System.nanoTime();
        ModelAnswer answer;
        try {
            answer = model.ask(question);
        } catch (RuntimeException e) {
            try {
                // What the provider says about a failure is about the call, not the document: kept as it is.
                record(context, step, question, null, (System.nanoTime() - started) / 1_000_000, String.valueOf(e));
            } catch (RuntimeException notRecorded) {
                // The call's own failure is the one to report.
                e.addSuppressed(notRecorded);
            }
            throw e;
        }
        JsonNode read = null;
        String unusable;
        if (!ModelAnswer.COMPLETE.equals(answer.finishReason())) {
            unusable = "The answer ended with " + answer.finishReason();
        } else {
            try {
                // A key given twice would leave one of its values unseen: such an answer is no JSON to take.
                read = json.reader()
                        .with(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
                        .readTree(answer.text());
                unusable = read.isObject() ? null : "The answer is no JSON object";
            } catch (JacksonException e) {
                // Not its message: it quotes the answer, which is the document's content.
                unusable = "The answer is no JSON";
            }
        }
        record(context, step, question, answer, answer.took().toMillis(), unusable);
        if (unusable != null) {
            throw CUT_OFF.equals(answer.finishReason())
                    ? new ModelAnswerUnusable.CutOff(unusable)
                    : new ModelAnswerUnusable(unusable);
        }
        return read;
    }

    // From the run's own row: for a run deleted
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
