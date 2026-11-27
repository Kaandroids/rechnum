package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.awaitility.Awaitility.await;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.Documents;
import de.rechnum.tenancy.RowLevelSecurity;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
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
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
@ExtendWith(OutputCaptureExtension.class)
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
    private Documents documents;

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
                step("read", 1, List.of("inspect"), context -> {
                    seen.add("read sees pages "
                            + context.output("inspect").get("pages").asInt());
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

    // Taken again and again it would fail the same way each time, and the document would be "being analysed" for
    // good: the run fails, with the reason at its last step, and a person may start it again.
    @Test
    void aRunWhoseEndCannotBeWrittenFailsInsteadOfBeingTakenForever() {
        var run = queuedRun();
        var worker = new AnalysisWorker(
                jdbc,
                rowLevelSecurity,
                transaction,
                List.of(new AnalysisPipeline(
                        AnalysisPipeline.Kind.DOCUMENT,
                        List.of(step("inspect", 1, context -> Map.of("pages", 3))),
                        (organization, ended, document, given) -> {
                            throw new IllegalStateException("The invoice was refused");
                        })),
                json,
                documents);

        worker.work();

        assertThat(statusOf(run)).isEqualTo("FAILED");
        assertThat(cannotBeAnalysed(run)).isNull();
        assertThat(waiting(run)).isFalse();
        assertThat(errorOf(run, "inspect")).startsWith("The run's end failed.").contains("The invoice was refused");
        assertThat(worker.work()).isZero();
    }

    // A discard holds the document and then cancels its run. The run's end has to take them in the same order: holding
    // the run while it waits for the document, each would wait for the other.
    @Test
    void theRunsEndWaitsForItsDocumentBeforeItHoldsTheRun() throws Exception {
        var run = queuedRun();
        var row = superuser
                .sql("select tenant_id, document_id from analysis_runs where id = ?")
                .param(run)
                .query((result, number) -> new UUID[] {
                    result.getObject("tenant_id", UUID.class), result.getObject("document_id", UUID.class)
                })
                .single();
        var held = new CountDownLatch(1);
        var letGo = new CountDownLatch(1);
        var holder = Executors.newVirtualThreadPerTaskExecutor();
        // The document held as a discard holds it, until the end is seen waiting.
        var holding =
                holder.submit(() -> transaction.executeWithoutResult(status -> rowLevelSecurity.inTenant(row[0], () -> {
                    assertThat(documents.holdForAnalysis(row[0], row[1])).isTrue();
                    held.countDown();
                    try {
                        letGo.await();
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                    return null;
                })));
        held.await();
        var working = holder.submit(() ->
                worker(step("inspect", 1, context -> Map.of("pages", 1))).work());
        try {
            await().atMost(Duration.ofSeconds(10))
                    .until(() -> superuser
                                    .sql("select count(*) from pg_stat_activity where wait_event_type = 'Lock'")
                                    .query(Long.class)
                                    .single()
                            > 0);

            // What a discard does next: it ends the run. It must not wait for the end that waits for the document.
            superuser.sql("set lock_timeout = '2s'").update();
            try {
                assertThat(superuser
                                .sql("update analysis_runs set started_at = started_at where id = ?")
                                .param(run)
                                .update())
                        .isOne();
            } finally {
                superuser.sql("reset lock_timeout").update();
            }
        } finally {
            letGo.countDown();
            holding.get(10, TimeUnit.SECONDS);
            working.get(10, TimeUnit.SECONDS);
            holder.shutdown();
        }

        assertThat(statusOf(run)).isEqualTo("DONE");
    }

    @Test
    void withoutStepsARunIsDoneAtOnce() {
        var run = queuedRun();

        worker().scheduled();

        assertThat(statusOf(run)).isEqualTo("DONE");
        assertThat(waiting(run)).isFalse();
    }

    // The gate for a document that is no invoice: the run is done, and nothing after it is worked or paid for.
    @Test
    void aStepThatEndsTheRunLeavesTheStepsAfterItUnworked() {
        var run = queuedRun();
        var later = new AtomicInteger();
        var worker = worker(
                step("read", 1, context -> Map.of("kind", "Newsletter")),
                ending("gate", context -> Map.of("result", "NO_INVOICE")),
                step("amounts", 1, context -> later.incrementAndGet()));

        worker.work();

        assertThat(later).hasValue(0);
        assertThat(statusOf(run)).isEqualTo("DONE");
        assertThat(steps(run))
                .containsExactly(
                        "read v1 DONE attempt 1 {\"kind\": \"Newsletter\"}",
                        "gate v1 DONE attempt 1 {\"result\": \"NO_INVOICE\"}");
        assertThat(waiting(run)).isFalse();
    }

    @Test
    void aRunGoesOnPastAStepWhoseResultDoesNotEndIt() {
        var run = queuedRun();
        var later = new AtomicInteger();
        var worker = worker(
                ending("gate", context -> Map.of("result", "INVOICE")),
                step("amounts", 1, context -> later.incrementAndGet()));

        worker.work();

        assertThat(later).hasValue(1);
        assertThat(statusOf(run)).isEqualTo("DONE");
    }

    // A run that goes on takes over what an earlier run finished. If it now ends at the gate, what stands after the
    // gate was made for another answer: it is marked as not worked and keeps no output.
    @Test
    void stepsAfterThePlaceARunEndsAtAreMarkedAsNotWorked() {
        var run = queuedRun();
        superuser.sql("""
                        insert into analysis_steps
                            (tenant_id, run_id, step, step_version, status, attempt, started_at, finished_at, output)
                        select tenant_id, id, 'amounts', 1, 'DONE', 1, now() - interval '1 hour',
                            now() - interval '1 hour', '{"total": "119,00"}'
                        from analysis_runs where id = ?""").param(run).update();
        var worker = worker(
                ending("gate", context -> Map.of("result", "NO_INVOICE")),
                step("amounts", 1, context -> Map.of("total", "never")));

        worker.work();

        assertThat(statusOf(run)).isEqualTo("DONE");
        assertThat(steps(run))
                .containsExactlyInAnyOrder(
                        "amounts v1 SKIPPED attempt 1 null", "gate v1 DONE attempt 1 {\"result\": \"NO_INVOICE\"}");
    }

    // A worker that stopped after the gate recorded its decision: the run that goes on is over at the gate as well.
    @Test
    void aRunThatGoesOnIsOverAtAStepThatEndedItBefore() {
        var run = queuedRun();
        var gates = new AtomicInteger();
        var later = new AtomicInteger();
        superuser.sql("""
                        insert into analysis_steps
                            (tenant_id, run_id, step, step_version, status, attempt, started_at, finished_at, output)
                        select tenant_id, id, 'gate', 1, 'DONE', 1, now(), now(), '{"result": "NO_INVOICE"}'
                        from analysis_runs where id = ?""").param(run).update();
        var worker = worker(
                ending("gate", context -> Map.of("result", "call " + gates.incrementAndGet())),
                step("amounts", 1, context -> later.incrementAndGet()));

        worker.work();

        assertThat(gates).hasValue(0);
        assertThat(later).hasValue(0);
        assertThat(statusOf(run)).isEqualTo("DONE");
    }

    // Trying again would not make the document readable: no further attempt, and the run says why (ADR 0040).
    @Test
    void aDocumentThatCannotBeAnalysedEndsItsRunForGoodAtOnce(CapturedOutput output) {
        var run = queuedRun();
        var attempts = new AtomicInteger();
        var later = new AtomicInteger();
        var worker = worker(
                step("inspect", 1, context -> {
                    attempts.incrementAndGet();
                    throw new CannotBeAnalysed(CannotBeAnalysed.Reason.TOO_LARGE);
                }),
                step("read", 1, context -> later.incrementAndGet()));

        worker.work();

        assertThat(statusOf(run)).isEqualTo("FAILED");
        assertThat(cannotBeAnalysed(run)).isEqualTo("TOO_LARGE");
        assertThat(steps(run)).containsExactly("inspect v1 FAILED attempt 1 null");
        assertThat(errorOf(run, "inspect")).isEqualTo("Cannot be analysed: TOO_LARGE");
        assertThat(waiting(run)).isFalse();
        assertThat(later).hasValue(0);
        assertThat(output).contains("cannot be analysed: TOO_LARGE");
    }

    @Test
    void whatTheReaderSaidAboutAnUnreadableDocumentIsKeptWithTheStepAndNotLogged(CapturedOutput output) {
        var run = queuedRun();
        var worker = worker(step("inspect", 1, context -> {
            throw new CannotBeAnalysed(
                    CannotBeAnalysed.Reason.BROKEN, new java.io.IOException("Unexpected token near Geheim GmbH"));
        }));

        worker.work();

        assertThat(cannotBeAnalysed(run)).isEqualTo("BROKEN");
        assertThat(errorOf(run, "inspect"))
                .startsWith("Cannot be analysed: BROKEN\n")
                .contains("java.io.IOException: Unexpected token near Geheim GmbH");
        assertThat(output)
                .contains("cannot be analysed: BROKEN (java.io.IOException)")
                .doesNotContain("Geheim GmbH");
    }

    // The same attempt would fail the same way, and each one is paid: the run fails at once. A person may start it
    // again later, so it carries no reason for being unreadable.
    @Test
    void aFailureNotWorthTryingAgainFailsTheRunAtOnce(CapturedOutput output) {
        var run = queuedRun();
        var attempts = new AtomicInteger();
        var worker = worker(step("read", 1, context -> {
            attempts.incrementAndGet();
            throw new ModelAnswerUnusable("The answer ended with MAX_TOKENS");
        }));

        worker.work();

        assertThat(attempts).hasValue(1);
        assertThat(statusOf(run)).isEqualTo("FAILED");
        assertThat(cannotBeAnalysed(run)).isNull();
        assertThat(steps(run)).containsExactly("read v1 FAILED attempt 1 null");
        assertThat(errorOf(run, "read")).contains("The answer ended with MAX_TOKENS");
        assertThat(waiting(run)).isFalse();
        assertThat(output).contains("not worth trying again: de.rechnum.analysis.ModelAnswerUnusable");
    }

    // A run that failed in a way that may pass carries no such reason: it can be started again.
    @Test
    void aRunThatFailedOnItsAttemptsIsNotMarkedAsUnreadable() {
        var run = queuedRun();
        var worker = worker(step("read", 1, context -> {
            throw new IllegalStateException("The model did not answer");
        }));

        for (var round = 0; round < AnalysisWorker.MAX_ATTEMPTS; round++) {
            worker.work();
            pauseIsOver(run);
        }

        assertThat(statusOf(run)).isEqualTo("FAILED");
        assertThat(cannotBeAnalysed(run)).isNull();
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

        for (var round = 1; round < AnalysisWorker.MAX_ATTEMPTS; round++) {
            worker.work();
            assertThat(statusOf(run)).isEqualTo("RUNNING");
            pauseIsOver(run);
        }
        // The last attempt ends the run at once: no pause for an attempt that will not come.
        worker.work();

        assertThat(attempts).hasValue(AnalysisWorker.MAX_ATTEMPTS);
        assertThat(statusOf(run)).isEqualTo("FAILED");
        assertThat(steps(run)).containsExactly("read v1 FAILED attempt 3 null");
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
        // The step says why it never finished, rather than looking as if it still ran.
        assertThat(steps(run)).containsExactly("inspect v1 FAILED attempt 3 null");
        assertThat(errorOf(run, "inspect")).contains("worker stopped");
        // It would stop the worker again: no retry is offered (ADR 0040).
        assertThat(cannotBeAnalysed(run)).isEqualTo("STOPS_THE_WORKER");
        assertThat(waiting(run)).isFalse();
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

    // Text read from a PDF can carry what the database refuses, such as a zero character.
    @Test
    void anOutputTheDatabaseRefusesFailsTheStepWithoutReachingTheLog(CapturedOutput output) {
        var run = queuedRun();
        var worker = worker(step("read", 1, context -> Map.of("sender", "Geheim GmbH\u0000")));

        assertThat(worker.work()).isOne();

        assertThat(steps(run)).containsExactly("read v1 FAILED attempt 1 null");
        assertThat(errorOf(run, "read")).isNotBlank();
        assertThat(statusOf(run)).isEqualTo("RUNNING");
        assertThat(output).doesNotContain("Geheim GmbH");
    }

    @Test
    void aFailureQuotingTextTheDatabaseRefusesIsStillRecorded() {
        var run = queuedRun();
        var worker = worker(step("read", 1, context -> {
            throw new IllegalStateException("Unreadable page text\u0000 after the zero character");
        }));

        worker.work();

        assertThat(steps(run)).containsExactly("read v1 FAILED attempt 1 null");
        assertThat(errorOf(run, "read")).contains("Unreadable page text after the zero character");
    }

    @Test
    void whatStopsTheWorkerIsLoggedByItsKindOnly(CapturedOutput output) {
        queuedRun();
        var worker = worker(step("read", 1, context -> {
            throw new StoppedWorker("while reading Geheim GmbH");
        }));

        worker.scheduled();

        assertThat(output).contains("StoppedWorker").doesNotContain("Geheim GmbH");
    }

    // A step that outlasts the hold loses its run to another worker; what it gives afterwards is dropped.
    @Test
    void aWorkerWhoseHoldRanOutDropsTheOutputOfItsStep() {
        var run = queuedRun();
        var later = new AtomicInteger();
        var other = worker();
        var worker = worker(
                step("inspect", 1, context -> {
                    pauseIsOver(run);
                    assertThat(other.take()).isPresent();
                    return Map.of("pages", 3);
                }),
                step("read", 1, context -> later.incrementAndGet()));

        worker.work();

        assertThat(later).hasValue(0);
        assertThat(steps(run)).containsExactly("inspect v1 RUNNING attempt 1 null");
        assertThat(statusOf(run)).isEqualTo("RUNNING");
        assertThat(waiting(run)).isTrue();
    }

    @Test
    void aWorkerWhoseHoldRanOutDropsTheFailureOfItsStep() {
        var run = queuedRun();
        var other = worker();
        var worker = worker(step("inspect", 1, context -> {
            pauseIsOver(run);
            assertThat(other.take()).isPresent();
            throw new IllegalStateException("The model did not answer");
        }));

        worker.work();

        assertThat(steps(run)).containsExactly("inspect v1 RUNNING attempt 1 null");
        // The other worker's hold stands: the run is not taken a third time.
        assertThat(worker.take()).isEmpty();
    }

    @Test
    void aStepFailingBecauseItsDocumentWasDeletedMeanwhileIsNoError(CapturedOutput output) {
        queuedRun();
        var worker = worker(step("inspect", 1, context -> {
            superuser
                    .sql("delete from documents where id = ?")
                    .param(context.documentId())
                    .update();
            throw new IllegalStateException("The file is gone");
        }));

        assertThat(worker.work()).isOne();

        assertThat(output).doesNotContain("could not be worked on").doesNotContain("failed on attempt");
    }

    // The jobs that share the scheduler's thread get their turn between two looks.
    @Test
    void worksNoMoreThanABatchOfRunsPerLook() {
        var organization = fixtures.organization();
        for (var place = 0; place <= AnalysisWorker.BATCH; place++) {
            superuser.tamper(
                    "insert into analysis_queue (run_id, organization_id) values (?, ?)",
                    UUID.randomUUID(),
                    organization);
        }
        var worker = worker();

        assertThat(worker.work()).isEqualTo(AnalysisWorker.BATCH);
        assertThat(worker.work()).isOne();
    }

    @Test
    void aFailureIsKeptWithItsFramesAndLoggedByItsKindAndCause(CapturedOutput output) {
        var run = queuedRun();
        var worker = worker(step("read", 1, context -> {
            throw new IllegalStateException("Reading Geheim GmbH", new IllegalArgumentException("Geheim GmbH"));
        }));

        worker.work();

        assertThat(errorOf(run, "read"))
                .contains("Reading Geheim GmbH")
                .contains("at de.rechnum.analysis.AnalysisWorkerTest")
                .contains("Caused by: java.lang.IllegalArgumentException");
        assertThat(output)
                .contains("java.lang.IllegalStateException caused by java.lang.IllegalArgumentException")
                .doesNotContain("Geheim GmbH");
    }

    @Test
    void aVeryLongFailureIsCut() {
        var run = queuedRun();
        var worker = worker(step("read", 1, context -> {
            throw new IllegalStateException("x".repeat(20_000));
        }));

        worker.work();

        assertThat(errorOf(run, "read")).hasSize(8000);
    }

    // Another version of a step gives something else for the same input: its old output is not reused.
    @Test
    void aStepOfAnotherVersionRunsAgainWhenTheRunGoesOn() {
        var run = queuedRun();
        worker(step("inspect", 1, context -> Map.of("pages", 3)), step("read", 1, context -> {
                    throw new IllegalStateException("The model did not answer");
                }))
                .work();
        pauseIsOver(run);
        var seen = new ArrayList<String>();

        worker(step("inspect", 2, context -> Map.of("pageCount", 3)), step("read", 1, List.of("inspect"), context -> {
                    seen.add(context.output("inspect").toString());
                    return Map.of();
                }))
                .work();

        assertThat(seen).containsExactly("{\"pageCount\":3}");
        // Its attempts start again with the new version.
        assertThat(steps(run)).contains("inspect v2 DONE attempt 1 {\"pageCount\": 3}");
        assertThat(statusOf(run)).isEqualTo("DONE");
    }

    // What a step declares it needs is all it can read: the generated diagram cannot say less than the code does.
    @Test
    void aStepIsHandedOnlyTheOutputsItSaysItNeeds() {
        var run = queuedRun();
        var seen = new ArrayList<String>();
        var worker = worker(
                step("inspect", 1, context -> Map.of("pages", 3)),
                step("read", 1, context -> Map.of("kind", "Rechnung")),
                step("gate", 1, List.of("read"), context -> {
                    seen.add(context.outputs().keySet().toString());
                    return Map.of();
                }));

        worker.work();

        assertThat(seen).containsExactly("[read]");
        assertThat(statusOf(run)).isEqualTo("DONE");
    }

    @Test
    void aStepAskingForAnOutputItDidNotDeclareFailsSayingSo() {
        var run = queuedRun();
        var worker = worker(
                step("inspect", 1, context -> Map.of("pages", 3)),
                step("gate", 1, context -> context.output("inspect").get("pages")));

        worker.work();

        assertThat(errorOf(run, "gate")).contains("inspect").contains("does not declare that it needs it");
    }

    // A step never works on an output that its own input no longer matches.
    @Test
    void aStepRunsAgainWhenAStepItNeedsRanAgain() {
        var run = queuedRun();
        var readings = new AtomicInteger();
        AnalysisStep read = step(
                "read",
                1,
                List.of("inspect"),
                context -> Map.of("reading", readings.incrementAndGet(), "of", context.output("inspect")));
        AnalysisStep gate = step("gate", 1, List.of("inspect", "read"), context -> {
            if (context.output("inspect").has("pages")) {
                throw new IllegalStateException("Not yet");
            }
            return Map.of("read", context.output("read"));
        });
        worker(step("inspect", 1, context -> Map.of("pages", 3)), read, gate).work();
        pauseIsOver(run);

        worker(step("inspect", 2, context -> Map.of("pageCount", 3)), read, gate)
                .work();

        assertThat(readings).hasValue(2);
        assertThat(steps(run))
                .contains("gate v1 DONE attempt 2 {\"read\": {\"of\": {\"pageCount\": 3}, \"reading\": 2}}");
    }

    // The worker may stop between a step that ran again and the steps that need it: what those gave before is older
    // than their input and is not used, however many attempts they had used.
    @Test
    void anOutputOlderThanItsInputIsNotUsedAgain() {
        var run = queuedRun();
        var readings = new AtomicInteger();
        AnalysisStep inspect = step("inspect", 1, context -> Map.of("pages", 3));
        AnalysisStep read =
                step("read", 1, List.of("inspect"), context -> Map.of("reading", readings.incrementAndGet()));
        var gates = new AtomicInteger();
        AnalysisStep gate = step("gate", 1, List.of("read"), context -> {
            if (gates.incrementAndGet() == 1) {
                throw new IllegalStateException("Not yet");
            }
            return Map.of();
        });
        worker(inspect, read, gate).work();
        superuser.sql("""
                        update analysis_steps set started_at = now() + interval '1 minute',
                            finished_at = now() + interval '1 minute'
                        where run_id = ? and step = 'inspect'""").param(run).update();
        superuser
                .sql("update analysis_steps set attempt = 3 where run_id = ? and step = 'read'")
                .param(run)
                .update();
        pauseIsOver(run);

        worker(inspect, read, gate).work();

        assertThat(readings).hasValue(2);
        assertThat(steps(run)).contains("read v1 DONE attempt 1 {\"reading\": 2}");
        assertThat(statusOf(run)).isEqualTo("DONE");
    }

    // What a step does to the outputs it is handed reaches neither the record nor the steps after it.
    @Test
    void aStepCannotChangeWhatTheStepsBeforeItGave() {
        var run = queuedRun();
        var seen = new ArrayList<String>();
        var worker = worker(
                step("inspect", 1, context -> Map.of("pages", 3)),
                step("read", 1, List.of("inspect"), context -> {
                    ((ObjectNode) context.output("inspect")).put("pages", 99);
                    assertThatThrownBy(() -> context.outputs().remove("inspect"))
                            .isInstanceOf(UnsupportedOperationException.class);
                    return Map.of();
                }),
                step("gate", 1, List.of("inspect"), context -> {
                    seen.add(context.output("inspect").toString());
                    return Map.of();
                }));

        worker.work();

        assertThat(seen).containsExactly("{\"pages\":3}");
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

    // These steps are stand-ins: what a real run leaves behind is InvoiceFromAnalysisTest's.
    private static final AnalysisWorker.RunEnd NOTHING_LEFT_BEHIND = (organization, run, document, given) -> {};

    private AnalysisWorker worker(AnalysisStep... steps) {
        return new AnalysisWorker(
                jdbc,
                rowLevelSecurity,
                transaction,
                List.of(new AnalysisPipeline(AnalysisPipeline.Kind.DOCUMENT, List.of(steps), NOTHING_LEFT_BEHIND)),
                json,
                documents);
    }

    /** A step that ends the run when its result is {@code NO_INVOICE}, as its description declares. */
    private static AnalysisStep ending(String id, Function<StepContext, Object> work) {
        return new AnalysisStep() {
            @Override
            public String id() {
                return id;
            }

            @Override
            public int version() {
                return 1;
            }

            @Override
            public StepDescription description() {
                return new StepDescription(
                        StepDescription.Kind.CODE,
                        "Stands for a gate.",
                        List.of(),
                        List.of(),
                        Map.of("NO_INVOICE", "the document is no invoice"));
            }

            @Override
            public Object run(StepContext context) {
                return work.apply(context);
            }
        };
    }

    private static AnalysisStep step(String id, int version, Function<StepContext, Object> work) {
        return step(id, version, List.of(), work);
    }

    private static AnalysisStep step(String id, int version, List<String> needs, Function<StepContext, Object> work) {
        return new AnalysisStep() {
            @Override
            public StepDescription description() {
                return new StepDescription(StepDescription.Kind.CODE, "Stands for a step.", needs, List.of());
            }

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

    private String cannotBeAnalysed(UUID run) {
        return superuser
                .sql("select cannot_be_analysed from analysis_runs where id = ?")
                .param(run)
                .query(String.class)
                .optional()
                .orElse(null);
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
    private static final class StoppedWorker extends Error {

        StoppedWorker() {}

        StoppedWorker(String message) {
            super(message);
        }
    }
}
