package de.rechnum.analysis;

import de.rechnum.document.Documents;
import de.rechnum.tenancy.RowLevelSecurity;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.Collections;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.function.ToIntFunction;
import org.jspecify.annotations.Nullable;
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
 * and the run goes on at its first unfinished step. Several workers take different runs. A run is of one pipeline,
 * whose steps it works (ADR 0056): the reading of a document, or the account assignment of its invoice.
 *
 * <p>A step has to finish within the hold. One that does not loses its run to another worker, and whatever it writes
 * afterwards is dropped: every write is kept only if this worker still holds the run.
 */
@Component
class AnalysisWorker {

    private static final Logger log = LoggerFactory.getLogger(AnalysisWorker.class);

    // How long a worker holds a run without a sign of life; renewed before and after every step.
    static final Duration HOLD = Duration.ofMinutes(5);

    // Counted before a step starts, so a step that takes the worker down uses them up too (ADR 0040).
    static final int MAX_ATTEMPTS = 3;

    // Runs worked per look, so the jobs that share the scheduler's thread get their turn.
    static final int BATCH = 20;

    // Before the next attempt of a failed step, longer each time.
    private static final int PAUSE_SECONDS = 30;

    // Enough for a failure's message and the frames that locate it.
    private static final int MAX_ERROR_LENGTH = 8000;

    private final JdbcClient jdbc;
    private final RowLevelSecurity rowLevelSecurity;
    private final TransactionTemplate transaction;
    private final Map<AnalysisPipeline.Kind, AnalysisPipeline> pipelines = new EnumMap<>(AnalysisPipeline.Kind.class);
    private final Documents documents;
    private final JsonMapper json;

    /** @param pipelines one of each kind */
    AnalysisWorker(
            JdbcClient jdbc,
            RowLevelSecurity rowLevelSecurity,
            TransactionTemplate transaction,
            List<AnalysisPipeline> pipelines,
            JsonMapper json,
            Documents documents) {
        for (var pipeline : pipelines) {
            if (this.pipelines.put(pipeline.kind(), pipeline) != null) {
                throw new IllegalArgumentException("Two pipelines of the kind " + pipeline.kind());
            }
        }
        this.documents = documents;
        this.jdbc = jdbc;
        this.rowLevelSecurity = rowLevelSecurity;
        this.transaction = transaction;
        this.json = json;
    }

    // Looks often, so a document is analysed soon after its upload. In production Cloud Run may have no instance up
    // and gives no CPU outside requests, so the worker will be triggered from outside (#294).
    @Scheduled(initialDelayString = "${rechnum.analysis.poll:PT5S}", fixedDelayString = "${rechnum.analysis.poll:PT5S}")
    void scheduled() {
        try {
            work();
        } catch (RuntimeException | Error e) {
            // Whatever stops the worker may quote a document: only its kind reaches the log (GDPR).
            log.error("The analysis worker stopped: {}", kind(e));
        }
    }

    /**
     * Works the runs that wait now, at most {@value BATCH} of them.
     *
     * @return how many runs were worked on
     */
    int work() {
        var worked = 0;
        while (worked < BATCH) {
            var run = take();
            if (run.isEmpty()) {
                break;
            }
            try {
                work(run.get());
            } catch (RuntimeException e) {
                // The run keeps its place in the queue and is taken again once its hold has run out. The failure
                // may quote the document: its kind only.
                log.error("Run {} could not be worked on: {}", run.get().runId(), kind(e));
            }
            worked++;
        }
        return worked;
    }

    /** Takes the run that waits longest and holds it, so no other worker takes it before its first step. */
    Optional<Waiting> take() {
        var claim = UUID.randomUUID();
        return transaction.execute(status -> jdbc.sql("""
                        update analysis_queue set available_at = now() + cast(? as interval), claimed_by = ?
                        where run_id = (
                            select run_id from analysis_queue
                            where available_at <= now()
                            order by available_at
                            limit 1
                            for update skip locked)
                        returning run_id, organization_id""")
                .params(HOLD.toSeconds() + " seconds", claim)
                .query((row, number) -> new Waiting(
                        row.getObject("run_id", UUID.class), row.getObject("organization_id", UUID.class), claim))
                .optional());
    }

    private void work(Waiting waiting) {
        var started = holding(
                waiting,
                () -> jdbc.sql("""
                                update analysis_runs set status = 'RUNNING', started_at = coalesce(started_at, now())
                                where id = ? returning document_id, pipeline""")
                        .param(waiting.runId())
                        .query((row, number) -> new Started(
                                row.getObject("document_id", UUID.class),
                                AnalysisPipeline.Kind.valueOf(row.getString("pipeline"))))
                        .optional()
                        .orElse(null),
                this::renew);
        if (started.isEmpty()) {
            // Gone with its document meanwhile; so is its place in the queue, unless something else left it behind.
            transaction.executeWithoutResult(status -> jdbc.sql(
                            "delete from analysis_queue where run_id = ? and not exists (select from analysis_runs where id = ?)")
                    .params(waiting.runId(), waiting.runId())
                    .update());
            return;
        }
        var documentId = started.get().documentId();
        var pipeline = Objects.requireNonNull(
                pipelines.get(started.get().pipeline()),
                () -> "No pipeline " + started.get().pipeline());
        var done = doneSoFar(waiting);
        var given = new LinkedHashMap<String, JsonNode>();
        var kept = new HashMap<String, Done>();
        AnalysisStep endedAt = null;
        for (var step : pipeline.steps()) {
            var before = done.get(step.id());
            if (before != null && stillHolds(before, step, kept)) {
                kept.put(step.id(), before);
                given.put(step.id(), before.output());
                if (step.description().endsRunWith(before.output())) {
                    endedAt = step;
                    break;
                }
                continue;
            }
            var begun = begin(waiting, step);
            if (begun.isEmpty()) {
                return;
            }
            if (!begun.get()) {
                // Whatever stopped the worker each time would stop it again: no retry is offered (ADR 0040).
                giveUp(
                        waiting,
                        step,
                        "The worker stopped during the step, on each of its attempts.",
                        CannotBeAnalysed.Reason.STOPS_THE_WORKER);
                log.warn(
                        "Run {} cannot be analysed: step {} stopped the worker on every attempt",
                        waiting.runId(),
                        step.id());
                return;
            }
            JsonNode recorded;
            try {
                var output = step.run(
                        new StepContext(waiting.runId(), waiting.organizationId(), documentId, needed(step, given)));
                // Recording belongs to the attempt: an output the database refuses is the step's failure, kept with
                // the step and not thrown into the log.
                recorded = json.valueToTree(output);
                if (!record(waiting, step, recorded)) {
                    return;
                }
            } catch (CannotBeAnalysed e) {
                refuse(waiting, step, e);
                return;
            } catch (NoUseTryingAgain e) {
                // The same attempt would fail the same way: the run fails now, and a person may start it again.
                if (giveUp(waiting, step, describe(e), null)) {
                    log.warn(
                            "Run {} failed: step {} failed in a way not worth trying again: {}",
                            waiting.runId(),
                            step.id(),
                            kind(e));
                }
                return;
            } catch (RuntimeException e) {
                failed(waiting, step, e);
                return;
            }
            given.put(step.id(), recorded);
            // The step decided that nothing is left to do, such as the gate for a document that is no invoice.
            if (step.description().endsRunWith(recorded)) {
                endedAt = step;
                break;
            }
        }
        var notWorked = endedAt == null ? List.<String>of() : stepsAfter(pipeline, endedAt);
        try {
            end(waiting, pipeline, documentId, given, notWorked);
        } catch (RuntimeException e) {
            // What stopped the run's end, such as an invoice the database refuses, would stop it again each time
            // the run is taken: the run fails instead, where a person sees it and may start it again.
            var last = endedAt != null
                    ? endedAt
                    : pipeline.steps().isEmpty() ? null : pipeline.steps().getLast();
            if (endFailed(waiting, last, describe(e))) {
                log.warn("Run {} failed: its end could not be written: {}", waiting.runId(), kind(e));
            }
        }
    }

    private void end(
            Waiting waiting,
            AnalysisPipeline pipeline,
            UUID documentId,
            Map<String, JsonNode> given,
            List<String> notWorked) {
        holding(
                waiting,
                () -> {
                    // The document before its run, as a discard takes them, so the two never wait for each other.
                    if (!documents.holdForAnalysis(waiting.organizationId(), documentId)) {
                        // Deleted for good meanwhile, and the run with it: nothing to end.
                        return null;
                    }
                    // What the end writes to, before the run, as a person's change takes them: the two never wait for
                    // each other.
                    pipeline.end().hold(waiting.organizationId(), documentId);
                    var ended = jdbc.sql("update analysis_runs set status = 'DONE', finished_at = now() where id = ?")
                            .param(waiting.runId())
                            .update();
                    // A run that goes on took over what an earlier run finished. What stands after the place this
                    // run ends at was made for another answer, and is not this run's result.
                    for (var step : notWorked) {
                        jdbc.sql("""
                                        update analysis_steps
                                        set status = 'SKIPPED', finished_at = now(), output = null, error = null
                                        where run_id = ? and step = ?""").params(waiting.runId(), step).update();
                    }
                    // With the run's end or not at all: a run that is no longer this worker's leaves no invoice,
                    // and one deleted with its document meanwhile has nothing to leave one for.
                    if (ended == 1) {
                        pipeline.end().record(waiting.organizationId(), waiting.runId(), documentId, given);
                    }
                    return ended;
                },
                this::release);
    }

    /**
     * Ends the run as failed because its end could not be written. The error is kept with the last step that was
     * worked, which a run started again works once more.
     *
     * @return whether the run was still this worker's
     */
    private boolean endFailed(Waiting waiting, @Nullable AnalysisStep last, String error) {
        return holding(
                        waiting,
                        () -> {
                            var ended = jdbc.sql(
                                            "update analysis_runs set status = 'FAILED', finished_at = now() where id = ?")
                                    .param(waiting.runId())
                                    .update();
                            if (last != null) {
                                jdbc.sql("""
                                                update analysis_steps set status = 'FAILED', finished_at = now(), error = ?
                                                where run_id = ? and step = ?""")
                                        .params("The run's end failed.\n" + error, waiting.runId(), last.id())
                                        .update();
                            }
                            return ended;
                        },
                        this::release)
                .isPresent();
    }

    private static List<String> stepsAfter(AnalysisPipeline pipeline, AnalysisStep ended) {
        var steps = pipeline.steps();
        return steps.subList(steps.indexOf(ended) + 1, steps.size()).stream()
                .map(AnalysisStep::id)
                .toList();
    }

    /**
     * Whether what a step gave earlier in this run can be used again: only if this version of the step gave it, since
     * another version gives something else for the same input, only if the step reads nothing but its inputs, and only
     * if it was made from what the steps it needs give now, so a step never works on an output that its own input no
     * longer matches.
     */
    private static boolean stillHolds(Done before, AnalysisStep step, Map<String, Done> kept) {
        return before.version() == step.version()
                && step.givesTheSameForTheSameInput()
                && step.description().needs().stream().allMatch(needed -> {
                    var input = kept.get(needed);
                    return input != null && !input.finishedAt().isAfter(before.startedAt());
                });
    }

    private Map<String, Done> doneSoFar(Waiting waiting) {
        var done = new LinkedHashMap<String, Done>();
        transaction.executeWithoutResult(status -> rowLevelSecurity.inTenant(
                waiting.organizationId(),
                () -> jdbc.sql("""
                        select step, step_version, output, started_at, finished_at from analysis_steps
                        where run_id = ? and status = 'DONE'""")
                        .param(waiting.runId())
                        .query((row, number) -> done.put(
                                row.getString("step"),
                                new Done(
                                        row.getInt("step_version"),
                                        json.readTree(row.getString("output")),
                                        row.getObject("started_at", OffsetDateTime.class),
                                        row.getObject("finished_at", OffsetDateTime.class))))
                        .list()));
        return done;
    }

    /**
     * Only the outputs the step says it needs, so what it declares is what it works on. Copies: what a step does to
     * them reaches neither the record nor the steps after it.
     */
    private static Map<String, JsonNode> needed(AnalysisStep step, Map<String, JsonNode> given) {
        var copy = new LinkedHashMap<String, JsonNode>();
        step.description()
                .needs()
                .forEach(needed -> copy.put(needed, given.get(needed).deepCopy()));
        return Collections.unmodifiableMap(copy);
    }

    /**
     * Counts the attempt before the step starts.
     *
     * @return whether an attempt was left; empty if the run is no longer this worker's
     */
    private Optional<Boolean> begin(Waiting waiting, AnalysisStep step) {
        // From the run's own row: a run deleted with its document meanwhile starts no step. The row is held against
        // being ended at the same moment, so a cancellation either comes first, and nothing here is kept, or waits and
        // then finds this step to end.
        return holding(
                waiting,
                () -> jdbc.sql("""
                                insert into analysis_steps
                                    (tenant_id, run_id, step, step_version, status, attempt, started_at)
                                select tenant_id, id, ?, ?, 'RUNNING', 1, now() from analysis_runs where id = ?
                                for share
                                on conflict (run_id, step) do update
                                    set status = 'RUNNING',
                                        attempt = case when analysis_steps.step_version = excluded.step_version
                                                and analysis_steps.status <> 'DONE'
                                            then analysis_steps.attempt + 1 else 1 end,
                                        step_version = excluded.step_version, started_at = now(),
                                        finished_at = null, output = null, error = null
                                    where analysis_steps.attempt < ?
                                        or analysis_steps.step_version <> excluded.step_version
                                        or analysis_steps.status = 'DONE'""")
                                .params(step.id(), step.version(), waiting.runId(), MAX_ATTEMPTS)
                                .update()
                        == 1,
                this::renew);
    }

    /** False if the run is no longer this worker's: the output is dropped then. */
    private boolean record(Waiting waiting, AnalysisStep step, JsonNode output) {
        return holding(
                        waiting,
                        () -> jdbc.sql("""
                                        update analysis_steps
                                        set status = 'DONE', finished_at = now(), output = cast(? as jsonb), error = null
                                        where run_id = ? and step = ?""")
                                .params(output.toString(), waiting.runId(), step.id())
                                .update(),
                        this::renew)
                .isPresent();
    }

    /** Leaves the run in the queue for another attempt after a pause, or ends it after the last one. */
    private void failed(Waiting waiting, AnalysisStep step, RuntimeException failure) {
        var attempt = holding(
                waiting,
                () -> jdbc.sql("""
                                update analysis_steps set status = 'FAILED', finished_at = now(), error = ?
                                where run_id = ? and step = ? returning attempt""")
                        .params(describe(failure), waiting.runId(), step.id())
                        .query(Integer.class)
                        .optional()
                        .orElse(null),
                held -> jdbc.sql("""
                                update analysis_queue
                                set available_at = now() + ? * interval '1 second'
                                    * (select attempt from analysis_steps where run_id = ? and step = ?)
                                where run_id = ? and claimed_by = ?""")
                        .params(PAUSE_SECONDS, held.runId(), step.id(), held.runId(), held.claim())
                        .update());
        if (attempt.isEmpty()) {
            // Deleted with its document, or taken by another worker: nothing of this attempt is kept.
            return;
        }
        // The failure itself may quote the document: its kind only, the rest is with the step.
        log.warn(
                "Step {} of run {} failed on attempt {}: {}", step.id(), waiting.runId(), attempt.get(), kind(failure));
        if (attempt.get() >= MAX_ATTEMPTS) {
            giveUp(waiting, step, null, null);
            log.warn("Run {} failed: step {} used up its attempts", waiting.runId(), step.id());
        }
    }

    /** Ends the run for good: trying again would not make its document readable, so none is offered (ADR 0040). */
    private void refuse(Waiting waiting, AnalysisStep step, CannotBeAnalysed refusal) {
        var why = "Cannot be analysed: " + refusal.reason();
        if (giveUp(
                waiting,
                step,
                refusal.getCause() == null ? why : why + "\n" + describe(refusal.getCause()),
                refusal.reason())) {
            // What the reader said may quote the document: its kind only, the rest is with the step.
            log.info(
                    "Run {} cannot be analysed: {}{}",
                    waiting.runId(),
                    refusal.reason(),
                    refusal.getCause() == null ? "" : " (" + kind(refusal.getCause()) + ")");
        }
    }

    /**
     * Ends the run as failed. A step still marked as running gets the error, saying why it never finished.
     *
     * @param forGood why no retry is offered, or null if the run may be started again
     * @return whether the run was still this worker's
     */
    private boolean giveUp(
            Waiting waiting, AnalysisStep step, @Nullable String error, CannotBeAnalysed.@Nullable Reason forGood) {
        return holding(
                        waiting,
                        () -> {
                            // The run before its step, as everything that changes both does, so two of them
                            // never wait for each other.
                            var ended = jdbc.sql("""
                                            update analysis_runs
                                            set status = 'FAILED', finished_at = now(), cannot_be_analysed = ?
                                            where id = ?""")
                                    .params(forGood == null ? null : forGood.name(), waiting.runId())
                                    .update();
                            jdbc.sql("""
                                            update analysis_steps set status = 'FAILED', finished_at = now(), error = ?
                                            where run_id = ? and step = ? and status = 'RUNNING'""")
                                    .params(error, waiting.runId(), step.id())
                                    .update();
                            return ended;
                        },
                        this::release)
                .isPresent();
    }

    /**
     * Does the work in the run's organization and keeps it only if this worker still holds the run. The run's rows come
     * first and its place in the queue last, the order in which a document's deletion takes them, so the two never wait
     * for each other.
     *
     * @return what the work gave; empty if it gave nothing, or the run is no longer this worker's
     */
    private <T> Optional<T> holding(Waiting waiting, Supplier<@Nullable T> work, ToIntFunction<Waiting> queue) {
        return Optional.ofNullable(transaction.execute(status ->
                rowLevelSecurity.inTenant(waiting.organizationId(), () -> {
                    var result = work.get();
                    if (result != null && queue.applyAsInt(waiting) != 1) {
                        status.setRollbackOnly();
                        return null;
                    }
                    return result;
                })));
    }

    private int renew(Waiting waiting) {
        return jdbc.sql("""
                        update analysis_queue set available_at = now() + cast(? as interval)
                        where run_id = ? and claimed_by = ?""")
                .params(HOLD.toSeconds() + " seconds", waiting.runId(), waiting.claim())
                .update();
    }

    private int release(Waiting waiting) {
        return jdbc.sql("delete from analysis_queue where run_id = ? and claimed_by = ?")
                .params(waiting.runId(), waiting.claim())
                .update();
    }

    /**
     * What failed and what caused it first, then the frames that locate it, as far as they fit; without a zero
     * character, which a text column refuses.
     */
    private static String describe(Throwable failure) {
        var text = new StringWriter();
        var causes = new HashSet<Throwable>();
        for (var cause = failure; cause != null && causes.add(cause); cause = cause.getCause()) {
            text.append(cause == failure ? "" : "Caused by: ")
                    .append(String.valueOf(cause))
                    .append('\n');
        }
        failure.printStackTrace(new PrintWriter(text));
        var described = text.toString().replace("\u0000", "");
        return described.length() <= MAX_ERROR_LENGTH ? described : described.substring(0, MAX_ERROR_LENGTH);
    }

    /** The class of a failure and of what caused it: never its message, which may quote a document. */
    private static String kind(Throwable failure) {
        var cause = failure;
        var seen = new HashSet<Throwable>();
        while (cause.getCause() != null && seen.add(cause)) {
            cause = cause.getCause();
        }
        return cause == failure
                ? failure.getClass().getName()
                : failure.getClass().getName() + " caused by "
                        + cause.getClass().getName();
    }

    /** What a run that is done leaves behind, written in the transaction that ends it (AnalysisOutcome). */
    @FunctionalInterface
    interface RunEnd {

        /** @param given what the steps gave, by step id; those after the place the run ended at are missing */
        void record(UUID organizationId, UUID runId, UUID documentId, Map<String, JsonNode> given);

        /**
         * Locks what {@link #record} writes to, before the run is ended, in the order a person's change locks them;
         * nothing for an end whose writes no person's change waits on with the run.
         */
        default void hold(UUID organizationId, UUID documentId) {}
    }

    /** @param claim what marks the run as taken by this worker */
    record Waiting(UUID runId, UUID organizationId, UUID claim) {}

    private record Started(UUID documentId, AnalysisPipeline.Kind pipeline) {}

    private record Done(int version, JsonNode output, OffsetDateTime startedAt, OffsetDateTime finishedAt) {}
}
