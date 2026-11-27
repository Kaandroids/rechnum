package de.rechnum.analysis;

import de.rechnum.tenancy.RowLevelSecurity;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * How a step embeds texts (ADR 0054): in one call, recorded with what it took, as {@link ModelCalls} records the
 * model's. The texts are not kept: they are the document's content, kept where the step keeps its output.
 */
@Component
class EmbeddingCalls {

    private final TextEmbeddings embeddings;
    private final JdbcClient jdbc;
    private final RowLevelSecurity rowLevelSecurity;
    private final TransactionTemplate transaction;

    EmbeddingCalls(
            TextEmbeddings embeddings,
            JdbcClient jdbc,
            RowLevelSecurity rowLevelSecurity,
            PlatformTransactionManager transactions) {
        this.embeddings = embeddings;
        this.jdbc = jdbc;
        this.rowLevelSecurity = rowLevelSecurity;
        // Its own transaction, whatever the caller is in: the record of a paid call stays when the step fails.
        this.transaction = new TransactionTemplate(transactions);
        this.transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    /** The model the vectors are made by now, which a vector kept is found by: another model's are never compared. */
    String model() {
        return embeddings.name();
    }

    /**
     * Embeds the texts for the step of the run, each for the task, in their order: in one call, as Google takes at most
     * {@link Embedding#MOST_PER_CALL}, so a step stays within the time a worker holds its run (AnalysisWorker.HOLD); a
     * document's positions are fewer (PositionNormalisation.MOST, and as many again added by hand).
     *
     * @return the vectors with the model that made them
     * @throws IllegalArgumentException if there are none, or more than one call takes
     * @throws ModelAnswerUnusable if the answer has no vector of {@link Embedding#DIMENSIONS} numbers for each text
     */
    Embedded embed(StepContext context, String step, Embedding.Task task, List<String> texts) {
        if (texts.isEmpty() || texts.size() > Embedding.MOST_PER_CALL) {
            throw new IllegalArgumentException(
                    "Between 1 and " + Embedding.MOST_PER_CALL + " texts, not " + texts.size());
        }
        var started = System.nanoTime();
        Embedded embedded;
        try {
            embedded = embeddings.embed(task, texts);
        } catch (RuntimeException e) {
            try {
                record(
                        context,
                        step,
                        task,
                        texts.size(),
                        null,
                        (System.nanoTime() - started) / 1_000_000,
                        e.toString());
            } catch (RuntimeException notRecorded) {
                // The call's own failure is the one to report.
                e.addSuppressed(notRecorded);
            }
            throw e;
        }
        // Recorded with what it took before it is checked: a paid call, whatever came back.
        var unusable = embedded.vectors().size() != texts.size()
                        || embedded.vectors().stream().anyMatch(vector -> vector.length != Embedding.DIMENSIONS)
                ? "The answer has " + embedded.vectors().size() + " vectors for " + texts.size()
                        + " texts, or of another length"
                : null;
        record(context, step, task, texts.size(), embedded, embedded.took().toMillis(), unusable);
        if (unusable != null) {
            // A vector short of a text would put every one after it on the wrong text.
            throw new ModelAnswerUnusable(unusable);
        }
        return embedded;
    }

    // From the run's own row: for a run deleted with its document meanwhile nothing is kept.
    private void record(
            StepContext context,
            String step,
            Embedding.Task task,
            int texts,
            @Nullable Embedded embedded,
            long durationMillis,
            @Nullable String error) {
        transaction.executeWithoutResult(status -> rowLevelSecurity.inTenant(
                context.organizationId(),
                () -> jdbc.sql("""
                        insert into analysis_embedding_calls
                            (tenant_id, run_id, step, task, model, location, texts, input_tokens, duration_ms, error)
                        select tenant_id, id, ?, ?, ?, ?, ?, ?, ?, ? from analysis_runs where id = ?""")
                        .params(
                                step,
                                task.name(),
                                embedded == null ? embeddings.name() : embedded.model(),
                                embedded == null ? null : embedded.location(),
                                texts,
                                embedded == null ? null : embedded.inputTokens(),
                                durationMillis,
                                error == null ? null : error.replace("\u0000", ""),
                                context.runId())
                        .update()));
    }
}
