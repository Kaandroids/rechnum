package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.tenancy.RowLevelSecurity;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class AnalysisWorkerTest {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private RowLevelSecurity rowLevelSecurity;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private JsonMapper json;

    @Autowired
    private AnalysisWorker productionWorker;

    private DocumentFixtures fixtures;

    @BeforeEach
    void fixtures() {
        fixtures = new DocumentFixtures(mvc, superuser);
        // Runs other tests left waiting are not this test's to work.
        superuser.sql("delete from analysis_queue").update();
    }

    @Test
    void runsTheStepsInOrderHandingEachWhatTheStepsBeforeItGave() {
        var run = queuedRun();
        var seen = new ArrayList<String>();
        var worker = worker(
                step("inspect", 2, context -> {
                    seen.add("inspect sees " + context.outputs().keySet());
                    return Map.of("pages", 3);
                }),
                step("read", 1, context -> {
                    seen.add("read sees pages "
                            + context.outputs().get("inspect").get("pages").asInt());
                    return Map.of("kind", "Rechnung");
                }));

        assertThat(worker.work()).isOne();

        assertThat(seen).containsExactly("inspect sees []", "read sees pages 3");
        assertThat(statusOf(run)).isEqualTo("DONE");
        assertThat(steps(run))
                .containsExactly(
                        "inspect v2 DONE attempt 1 {\"pages\": 3}", "read v1 DONE attempt 1 {\"kind\": \"Rechnung\"}");
        assertThat(waiting(run)).isFalse();
    }

    @Test
    void aStepWorksOnItsRunsDocumentInItsOrganization() {
        var organization = fixtures.organization();
        var document =
                fixtures.upload(fixtures.member(organization, "ACCOUNTANT"), "a.pdf", "%PDF-1.7 " + UUID.randomUUID());
        var contexts = new ArrayList<StepContext>();
        var worker = worker(step("inspect", 1, context -> {
            contexts.add(context);
            return Map.of();
        }));

        worker.work();

        assertThat(contexts).singleElement().satisfies(context -> {
            assertThat(context.documentId()).isEqualTo(document);
            assertThat(context.organizationId()).isEqualTo(organization);
        });
        assertThat(superuser
                        .sql("select tenant_id from analysis_steps where run_id = ?")
                        .param(contexts.getFirst().runId())
                        .query(UUID.class)
                        .single())
                .isEqualTo(organization);
    }

    // Until the steps are built (#337 and after), the pipeline is empty.
    @Test
    void withoutStepsARunIsDoneAtOnce() {
        var run = queuedRun();

        productionWorker.scheduled();

        assertThat(statusOf(run)).isEqualTo("DONE");
        assertThat(waiting(run)).isFalse();
    }

    @Test
    void aFailedStepIsTriedAgainAfterAPauseAndTheRunGoesOnWhereItStopped() {
        var run = queuedRun();
        var inspections = new AtomicInteger();
        var readings = new AtomicInteger();
        var worker = worker(
                step("inspect", 1, context -> Map.of("call", inspections.incrementAndGet())),
                step("read", 1, context -> {
                    if (readings.incrementAndGet() == 1) {
                        throw new IllegalStateException("The model did not answer");
                    }
                    return Map.of("kind", "Rechnung");
                }));

        worker.work();

        assertThat(statusOf(run)).isEqualTo("RUNNING");
        assertThat(steps(run)).last().isEqualTo("read v1 FAILED attempt 1 null");
        assertThat(errorOf(run, "read")).contains("The model did not answer");
        // It waits out its pause, which is shorter than a worker's hold: nothing to take yet.
        assertThat(worker.work()).isZero();
        assertThat(superuser
                        .sql("select available_at < now() + interval '1 minute' from analysis_queue where run_id = ?")
                        .param(run)
                        .query(Boolean.class)
                        .single())
                .isTrue();

        pauseIsOver(run);
        worker.work();

        assertThat(statusOf(run)).isEqualTo("DONE");
        assertThat(steps(run)).last().isEqualTo("read v1 DONE attempt 2 {\"kind\": \"Rechnung\"}");
        assertThat(errorOf(run, "read")).isNull();
        // The step before it is not repeated.
        assertThat(inspections).hasValue(1);
    }

    @Test
    void aRunFailsOnceAStepUsedUpItsAttempts() {
        var run = queuedRun();
        var attempts = new AtomicInteger();
        var worker = worker(step("read", 1, context -> {
            attempts.incrementAndGet();
            throw new IllegalStateException("The model did not answer");
        }));

        for (var round = 0; round <= AnalysisWorker.MAX_ATTEMPTS; round++) {
            worker.work();
            pauseIsOver(run);
        }

        assertThat(attempts).hasValue(AnalysisWorker.MAX_ATTEMPTS);
        assertThat(statusOf(run)).isEqualTo("FAILED");
        assertThat(waiting(run)).isFalse();
    }

    // A step that takes the worker down never reports its failure; its attempt was counted before it started (ADR
    // 0040).
    @Test
    void aStepThatTookTheWorkerDownIsNotTriedForever() {
        var run = queuedRun();
        var attempts = new AtomicInteger();
        var worker = worker(step("inspect", 1, context -> {
            attempts.incrementAndGet();
            throw new StoppedWorker();
        }));

        for (var round = 0; round <= AnalysisWorker.MAX_ATTEMPTS; round++) {
            try {
                worker.work();
            } catch (StoppedWorker stopped) {
                // The worker is gone; another takes the run once its hold has run out.
            }
            pauseIsOver(run);
        }

        assertThat(attempts).hasValue(AnalysisWorker.MAX_ATTEMPTS);
        assertThat(statusOf(run)).isEqualTo("FAILED");
    }

    @Test
    void aRunHeldByAWorkerIsNotTakenByAnother() {
        var run = queuedRun();
        var takenByOthers = new ArrayList<Integer>();
        var other = worker(step("inspect", 1, context -> Map.of()));
        var worker = worker(step("inspect", 1, context -> {
            takenByOthers.add(other.work());
            return Map.of();
        }));

        worker.work();

        assertThat(takenByOthers).containsExactly(0);
        assertThat(statusOf(run)).isEqualTo("DONE");
    }

    // Between taking a run and starting its first step, nothing else marks it as being worked on.
    @Test
    void aRunIsHeldFromTheMomentItIsTaken() {
        var run = queuedRun();
        var worker = worker(step("inspect", 1, context -> Map.of()));

        assertThat(worker.take()).map(AnalysisWorker.Waiting::runId).contains(run);

        assertThat(worker.take()).isEmpty();
    }

    @Test
    void aRunWhoseDocumentIsDeletedMeanwhileStartsNoFurtherStep() {
        var run = queuedRun();
        var later = new AtomicInteger();
        var worker = worker(
                step("inspect", 1, context -> {
                    // Deleted for good while the step worked: the run and its place in the queue go with it.
                    superuser
                            .sql("delete from documents where id = ?")
                            .param(context.documentId())
                            .update();
                    return Map.of();
                }),
                step("read", 1, context -> later.incrementAndGet()));

        worker.work();

        assertThat(later).hasValue(0);
        assertThat(superuser
                        .sql("select count(*) from analysis_runs where id = ?")
                        .param(run)
                        .query(Integer.class)
                        .single())
                .isZero();
    }

    // Cannot happen while the database keeps a run's place in the queue with the run; if it ever does, the place
    // is cleared rather than taken again for ever.
    @Test
    void aPlaceInTheQueueWithoutItsRunIsCleared() {
        var orphan = UUID.randomUUID();
        superuser.tamper(
                "insert into analysis_queue (run_id, organization_id) values (?, ?)", orphan, fixtures.organization());

        assertThat(worker(step("inspect", 1, context -> Map.of())).work()).isOne();

        assertThat(waiting(orphan)).isFalse();
    }

    private AnalysisWorker worker(AnalysisStep... steps) {
        return new AnalysisWorker(jdbc, rowLevelSecurity, transaction, new AnalysisPipeline(List.of(steps)), json);
    }

    private static AnalysisStep step(String id, int version, Function<StepContext, Object> work) {
        return new AnalysisStep() {
            @Override
            public String id() {
                return id;
            }

            @Override
            public int version() {
                return version;
            }

            @Override
            public Object run(StepContext context) {
                return work.apply(context);
            }
        };
    }

    private UUID queuedRun() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        var document = fixtures.upload(accountant, "RE-2026-11-4711.pdf", "%PDF-1.7 " + UUID.randomUUID());
        return superuser
                .sql("select id from analysis_runs where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
    }

    private String statusOf(UUID run) {
        return superuser
                .sql("select status from analysis_runs where id = ?")
                .param(run)
                .query(String.class)
                .single();
    }

    private List<String> steps(UUID run) {
        return superuser.sql("""
                        select step || ' v' || step_version || ' ' || status || ' attempt ' || attempt || ' '
                            || coalesce(output::text, 'null')
                        from analysis_steps where run_id = ? order by started_at""").param(run).query(String.class).list();
    }

    private String errorOf(UUID run, String step) {
        return superuser
                .sql("select error from analysis_steps where run_id = ? and step = ?")
                .params(run, step)
                .query(String.class)
                .optional()
                .orElse(null);
    }

    private boolean waiting(UUID run) {
        return superuser
                        .sql("select count(*) from analysis_queue where run_id = ?")
                        .param(run)
                        .query(Integer.class)
                        .single()
                > 0;
    }

    private void pauseIsOver(UUID run) {
        superuser
                .sql("update analysis_queue set available_at = now() where run_id = ?")
                .param(run)
                .update();
    }

    /** Stands for the worker's process ending in the middle of a step. */
    private static final class StoppedWorker extends Error {}
}
