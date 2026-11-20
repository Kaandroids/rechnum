package de.rechnum.analysis;

import de.rechnum.tenancy.RowLevelSecurity;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Works the runs that wait (ADR 0039). It takes a run by holding it for a while rather than by keeping a transaction
 * open, so a step may take as long as a model's answer; a worker that stops lets go of the run when its hold runs out,
 * and the run goes on at its first unfinished step. Several workers take different runs.
 */
@Component
class AnalysisWorker {

    private static final Logger log = LoggerFactory.getLogger(AnalysisWorker.class);

    // How long a worker holds a run without a sign of life; renewed before every step.
    static final Duration HOLD = Duration.ofMinutes(5);

    // Counted before a step starts, so a step that takes the worker down uses them up too (ADR 0040).
    static final int MAX_ATTEMPTS = 3;

    // Before the next attempt of a failed step, longer each time.
    private static final Duration PAUSE = Duration.ofSeconds(30);

    private final JdbcClient jdbc;
    private final RowLevelSecurity rowLevelSecurity;
    private final TransactionTemplate transaction;
    private final AnalysisPipeline pipeline;
    private final JsonMapper json;

    AnalysisWorker(
            JdbcClient jdbc,
            RowLevelSecurity rowLevelSecurity,
            TransactionTemplate transaction,
            AnalysisPipeline pipeline,
            JsonMapper json) {
        this.jdbc = jdbc;
        this.rowLevelSecurity = rowLevelSecurity;
        this.transaction = transaction;
        this.pipeline = pipeline;
        this.json = json;
    }

    // Looks often, so a document is analysed soon after its upload. In production Cloud Run may have no instance up
    // and gives no CPU outside requests, so the worker will be triggered from outside (#294).
    @Scheduled(initialDelayString = "${rechnum.analysis.poll:PT5S}", fixedDelayString = "${rechnum.analysis.poll:PT5S}")
    void scheduled() {
        work();
    }

    /**
     * Works every run that waits now.
     *
     * @return how many runs were worked on
     */
    int work() {
        var worked = 0;
        for (var run = take(); run.isPresent(); run = take()) {
            work(run.get());
            worked++;
        }
        return worked;
    }

    /** Takes the run that waits longest and holds it, so no other worker takes it before its first step. */
    Optional<Waiting> take() {
        return transaction.execute(status -> {
            var waiting = jdbc.sql("""
                            select run_id, organization_id from analysis_queue
                            where available_at <= now()
                            order by available_at
                            limit 1
                            for update skip locked""")
                    .query((row, number) -> new Waiting(
                            row.getObject("run_id", UUID.class), row.getObject("organization_id", UUID.class)))
                    .optional();
            waiting.ifPresent(this::hold);
            return waiting;
        });
    }

    private void work(Waiting waiting) {
        var documentId = inOrganization(
                waiting,
                () -> jdbc.sql("""
                        update analysis_runs set status = 'RUNNING', started_at = coalesce(started_at, now())
                        where id = ? returning document_id""").param(waiting.runId()).query(UUID.class).optional());
        // Gone with its document meanwhile; so is its place in the queue, unless something else left it behind.
        if (documentId.isEmpty()) {
            transaction.executeWithoutResult(status -> jdbc.sql("delete from analysis_queue where run_id = ?")
                    .param(waiting.runId())
                    .update());
            return;
        }
        var outputs = outputsSoFar(waiting);
        for (var step : pipeline.steps()) {
            if (outputs.containsKey(step.id())) {
                continue;
            }
            var attempt = begin(waiting, step);
            if (attempt == Attempt.USED_UP) {
                finish(waiting, "FAILED");
                log.warn("Run {} failed: step {} used up its attempts", waiting.runId(), step.id());
                return;
            }
            if (attempt == Attempt.RUN_GONE) {
                return;
            }
            Object output;
            try {
                output =
                        step.run(new StepContext(waiting.runId(), waiting.organizationId(), documentId.get(), outputs));
            } catch (RuntimeException e) {
                failed(waiting, step, e);
                return;
            }
            var recorded = json.valueToTree(output);
            inOrganization(
                    waiting,
                    () -> jdbc.sql("""
                            update analysis_steps set status = 'DONE', finished_at = now(), output = cast(? as jsonb),
                                error = null
                            where run_id = ? and step = ?""")
                            .params(recorded.toString(), waiting.runId(), step.id())
                            .update());
            outputs.put(step.id(), recorded);
        }
        finish(waiting, "DONE");
    }

    private Map<String, JsonNode> outputsSoFar(Waiting waiting) {
        var outputs = new LinkedHashMap<String, JsonNode>();
        inOrganization(
                waiting,
                () -> jdbc.sql(
                                "select step, output from analysis_steps where run_id = ? and status = 'DONE' order by started_at")
                        .param(waiting.runId())
                        .query((row, number) ->
                                outputs.put(row.getString("step"), json.readTree(row.getString("output"))))
                        .list());
        return outputs;
    }

    /** Counts the attempt before the step starts, and renews the hold. */
    private Attempt begin(Waiting waiting, AnalysisStep step) {
        return inOrganization(waiting, () -> {
            hold(waiting);
            // From the run's own row: a run deleted with its document meanwhile starts no step.
            var started = jdbc.sql("""
                            insert into analysis_steps
                                (tenant_id, run_id, step, step_version, status, attempt, started_at)
                            select tenant_id, id, ?, ?, 'RUNNING', 1, now() from analysis_runs where id = ?
                            on conflict (run_id, step) do update
                                set status = 'RUNNING', attempt = analysis_steps.attempt + 1,
                                    step_version = excluded.step_version, started_at = now(),
                                    finished_at = null
                                where analysis_steps.attempt < ?""")
                    .params(step.id(), step.version(), waiting.runId(), MAX_ATTEMPTS)
                    .update();
            if (started == 1) {
                return Attempt.STARTED;
            }
            var exists = jdbc.sql("select count(*) from analysis_runs where id = ?")
                    .param(waiting.runId())
                    .query(Integer.class)
                    .single();
            return exists == 1 ? Attempt.USED_UP : Attempt.RUN_GONE;
        });
    }

    /** Left in the queue for another attempt after a pause, which the next attempt counts against the limit. */
    private void failed(Waiting waiting, AnalysisStep step, RuntimeException failure) {
        var attempt = inOrganization(
                waiting,
                () -> jdbc.sql("""
                        update analysis_steps set status = 'FAILED', finished_at = now(), error = ?
                        where run_id = ? and step = ? returning attempt""")
                        .params(String.valueOf(failure), waiting.runId(), step.id())
                        .query(Integer.class)
                        .single());
        transaction.executeWithoutResult(status -> jdbc.sql(
                        "update analysis_queue set available_at = now() + cast(? as interval) where run_id = ?")
                .params(PAUSE.multipliedBy(attempt).toSeconds() + " seconds", waiting.runId())
                .update());
        // The failure itself may quote the document: its kind only, the rest is with the step.
        log.warn(
                "Step {} of run {} failed on attempt {}: {}",
                step.id(),
                waiting.runId(),
                attempt,
                failure.getClass().getName());
    }

    private void finish(Waiting waiting, String status) {
        transaction.executeWithoutResult(done -> rowLevelSecurity.inTenant(waiting.organizationId(), () -> {
            jdbc.sql("update analysis_runs set status = ?, finished_at = now() where id = ?")
                    .params(status, waiting.runId())
                    .update();
            return jdbc.sql("delete from analysis_queue where run_id = ?")
                    .param(waiting.runId())
                    .update();
        }));
    }

    private void hold(Waiting waiting) {
        jdbc.sql("update analysis_queue set available_at = now() + cast(? as interval) where run_id = ?")
                .params(HOLD.toSeconds() + " seconds", waiting.runId())
                .update();
    }

    private <T> T inOrganization(Waiting waiting, Supplier<T> work) {
        return transaction.execute(status -> rowLevelSecurity.inTenant(waiting.organizationId(), work));
    }

    record Waiting(UUID runId, UUID organizationId) {}

    private enum Attempt {
        STARTED,
        USED_UP,
        RUN_GONE
    }
}
