package de.rechnum.analysis;

import de.rechnum.tenancy.RowLevelSecurity;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * How a step embeds texts (ADR 0054): in calls of at most {@link Embedding#MOST_PER_CALL}, each recorded with what it
 * took, as {@link ModelCalls} records the model's. The texts are not kept: they are the document's content, kept where
 * the step keeps its output.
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

    /**
     * Embeds the texts for the step of the run, each said to be for the task, in their order.
     *
     * @return the vectors with the model that made them, and what all calls took together
     */
    Embedded embed(StepContext context, String step, Embedding.Task task, List<String> texts) {
        var vectors = new ArrayList<float[]>();
        String model = embeddings.name();
        String location = null;
        var tokens = 0;
        var took = Duration.ZERO;
        for (var from = 0; from < texts.size(); from += Embedding.MOST_PER_CALL) {
            var part = texts.subList(from, Math.min(texts.size(), from + Embedding.MOST_PER_CALL)).stream()
                    .map(task::prefixed)
                    .toList();
            var started = System.nanoTime();
            Embedded embedded;
            try {
                embedded = embeddings.embed(part);
            } catch (RuntimeException e) {
                try {
                    record(context, step, task, part.size(), null, (System.nanoTime() - started) / 1_000_000, e);
                } catch (RuntimeException notRecorded) {
                    // The call's own failure is the one to report.
                    e.addSuppressed(notRecorded);
                }
                throw e;
            }
            record(context, step, task, part.size(), embedded, embedded.took().toMillis(), null);
            vectors.addAll(embedded.vectors());
            model = embedded.model();
            location = embedded.location();
            tokens += embedded.inputTokens();
            took = took.plus(embedded.took());
        }
        return new Embedded(vectors, model, location == null ? "none" : location, tokens, took);
    }

    // From the run's own row: for a run deleted with its document meanwhile nothing is kept.
    private void record(
            StepContext context,
            String step,
            Embedding.Task task,
            int texts,
            @Nullable Embedded embedded,
            long durationMillis,
            @Nullable RuntimeException error) {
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
                                error == null ? null : String.valueOf(error).replace("\u0000", ""),
                                context.runId())
                        .update()));
    }
}
