package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.AuditTrail;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import de.rechnum.ratelimit.RateLimiter;
import de.rechnum.tenancy.RowLevelSecurity;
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
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

/** What happens to a document's analysis when the document changes (ADR 0039, #338). */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class AnalysisLifecycleTest {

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
    private RateLimiter rateLimiter;

    private DocumentFixtures fixtures;
    private Member accountant;

    @BeforeEach
    void fixtures() {
        fixtures = new DocumentFixtures(mvc, superuser);
        accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        // Runs other tests left waiting are not this test's to work.
        superuser.sql("delete from analysis_queue").update();
    }

    @Test
    void discardingADocumentCancelsItsWaitingRun() {
        var document = upload();

        act(accountant, document, "discard");

        assertThat(runs(document)).containsExactly("CANCELLED");
        assertThat(waiting(document)).isZero();
        assertThat(worker(step("inspect", context -> Map.of())).work()).isZero();
    }

    // A model's answer may arrive long after the document went to the trash: it is dropped, and nothing follows it.
    @Test
    void whatAStepGivesAfterItsDocumentWasDiscardedIsDropped() {
        var document = upload();
        var later = new AtomicInteger();
        var worker = worker(
                step("read", context -> {
                    act(accountant, document, "discard");
                    return Map.of("kind", "Rechnung");
                }),
                step("gate", context -> later.incrementAndGet()));

        worker.work();

        assertThat(runs(document)).containsExactly("CANCELLED");
        assertThat(steps(document)).containsExactly("read FAILED null Cancelled: the document was put in the trash");
        assertThat(later).hasValue(0);
    }

    @Test
    void aStepFailingAfterItsDocumentWasDiscardedIsNotTriedAgain() {
        var document = upload();
        var worker = worker(step("read", context -> {
            act(accountant, document, "discard");
            throw new IllegalStateException("The model did not answer");
        }));

        worker.work();

        assertThat(runs(document)).containsExactly("CANCELLED");
        assertThat(steps(document)).containsExactly("read FAILED null Cancelled: the document was put in the trash");
        assertThat(waiting(document)).isZero();
    }

    @Test
    void restoringADocumentWhoseRunWasCancelledQueuesANewRun() {
        var document = upload();
        act(accountant, document, "discard");

        act(accountant, document, "restore");

        assertThat(runs(document)).containsExactly("CANCELLED", "QUEUED");
        assertThat(waiting(document)).isOne();
    }

    // Its result holds: analysing it again would be paid for nothing.
    @Test
    void restoringADocumentThatWasAnalysedQueuesNothing() {
        var document = upload();
        worker(step("inspect", context -> Map.of())).work();
        act(accountant, document, "discard");

        act(accountant, document, "restore");

        assertThat(runs(document)).containsExactly("DONE");
    }

    // A failed run is started again by a person, not by a restore.
    @Test
    void restoringADocumentWhoseRunFailedQueuesNothing() {
        var document = upload();
        failFor(document, null);
        act(accountant, document, "discard");

        act(accountant, document, "restore");

        assertThat(runs(document)).containsExactly("FAILED");
    }

    @Test
    void anExactCopyIsAnalysedOnceItIsKeptAsADocumentOfItsOwn() {
        var copy = copyOf(upload("%PDF-1.7 the same bytes " + accountant.userId()));
        assertThat(runs(copy)).isEmpty();

        act(accountant, copy, "keep");

        assertThat(runs(copy)).containsExactly("QUEUED");
        assertThat(waiting(copy)).isOne();
    }

    @Test
    void anExactCopyRestoredWhileStillInDoubtIsNotAnalysed() {
        var copy = copyOf(upload("%PDF-1.7 the same bytes " + accountant.userId()));
        act(accountant, copy, "discard");

        act(accountant, copy, "restore");

        assertThat(runs(copy)).isEmpty();
    }

    // The other file is gone for good, so the copy is a document of its own.
    @Test
    void anExactCopyIsAnalysedOnceTheFileItWasComparedWithIsDeleted() {
        var original = upload("%PDF-1.7 the same bytes " + accountant.userId());
        var copy = copyOf(original);

        deleteForGood(original);

        assertThat(runs(copy)).containsExactly("QUEUED");
        assertThat(waiting(copy)).isOne();
    }

    // In the trash nothing is analysed: the copy waits for its restore.
    @Test
    void anExactCopyInTheTrashIsAnalysedOnlyWhenItIsRestored() {
        var original = upload("%PDF-1.7 the same bytes " + accountant.userId());
        var copy = copyOf(original);
        act(accountant, copy, "discard");

        deleteForGood(original);

        assertThat(runs(copy)).isEmpty();

        act(accountant, copy, "restore");

        assertThat(runs(copy)).containsExactly("QUEUED");
    }

    @Test
    void aFailedAnalysisIsStartedAgainWithAnAuditEntry() {
        var document = upload();
        failFor(document, null);

        assertThat(retry(accountant, document)).hasStatus(HttpStatus.NO_CONTENT);

        assertThat(runs(document)).containsExactly("FAILED", "QUEUED");
        assertThat(waiting(document)).isOne();
        assertThat(AuditTrail.actions(superuser, accountant.organizationId()))
                .last()
                .isEqualTo("document.analysis_retried");
        // A second click finds the analysis running already.
        assertThat(retry(accountant, document)).hasStatus(HttpStatus.CONFLICT);
        assertThat(runs(document)).containsExactly("FAILED", "QUEUED");
    }

    // Trying again would not make the document readable (ADR 0040).
    @Test
    void aDocumentThatCannotBeAnalysedOffersNoRetry() {
        var document = upload();
        failFor(document, "ENCRYPTED");

        assertThat(retry(accountant, document)).hasStatus(HttpStatus.CONFLICT);

        assertThat(runs(document)).containsExactly("FAILED");
    }

    @Test
    void onlyAFailedAnalysisOfADocumentOutsideTheTrashIsStartedAgain() {
        var waitingDocument = upload();
        var analysed = upload();
        superuser
                .sql("update analysis_runs set status = 'DONE' where document_id = ?")
                .param(analysed)
                .update();
        var inTrash = upload();
        failFor(inTrash, null);
        act(accountant, inTrash, "discard");
        var copy = copyOf(upload("%PDF-1.7 the same bytes " + accountant.userId()));

        assertThat(retry(accountant, waitingDocument)).hasStatus(HttpStatus.CONFLICT);
        assertThat(retry(accountant, analysed)).hasStatus(HttpStatus.CONFLICT);
        assertThat(retry(accountant, inTrash)).hasStatus(HttpStatus.CONFLICT);
        assertThat(retry(accountant, copy)).hasStatus(HttpStatus.CONFLICT);

        assertThat(runs(inTrash)).containsExactly("FAILED");
        assertThat(runs(copy)).isEmpty();
    }

    @Test
    void aRetryNeedsThePermissionToEditDocumentsInTheDocumentsOrganization() {
        var document = upload();
        failFor(document, null);
        var viewer = fixtures.member(accountant.organizationId(), "VIEWER");
        var elsewhere = fixtures.member(fixtures.organization(), "ACCOUNTANT");

        assertThat(retry(viewer, document)).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(retry(elsewhere, document)).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(retry(accountant, UUID.randomUUID())).hasStatus(HttpStatus.NOT_FOUND);

        assertThat(runs(document)).containsExactly("FAILED");
    }

    // A retry runs the analysis again, which means paid calls to a model.
    @Test
    void retriesAreLimitedPerPersonAndPerOrganization() {
        var document = upload();
        failFor(document, null);
        var colleague = fixtures.member(accountant.organizationId(), "ACCOUNTANT");
        rateLimiter.consume(
                AnalysisRateLimits.RETRIES_PER_MEMBER,
                accountant.userId() + ":" + accountant.organizationId(),
                AnalysisRateLimits.RETRIES_PER_MEMBER.requests());

        assertThat(retry(accountant, document)).hasStatus(HttpStatus.TOO_MANY_REQUESTS);

        rateLimiter.consume(
                AnalysisRateLimits.RETRIES_PER_ORGANIZATION,
                accountant.organizationId().toString(),
                AnalysisRateLimits.RETRIES_PER_ORGANIZATION.requests());

        assertThat(retry(colleague, document)).hasStatus(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(runs(document)).containsExactly("FAILED");
    }

    private UUID upload() {
        return upload("%PDF-1.7 " + UUID.randomUUID());
    }

    private UUID upload(String content) {
        return fixtures.upload(accountant, "RE-2026-11-4711.pdf", content);
    }

    /** Uploads the same bytes again: found to be an exact copy, in doubt until a person decides. */
    private UUID copyOf(UUID original) {
        var content = superuser
                .sql("select sha256 from documents where id = ?")
                .param(original)
                .query(String.class)
                .single();
        assertThat(content).isNotBlank();
        return fixtures.upload(accountant, "RE-2026-11-4711 (1).pdf", "%PDF-1.7 the same bytes " + accountant.userId());
    }

    private void deleteForGood(UUID document) {
        act(accountant, document, "discard");
        assertThat(mvc.delete()
                        .uri("/api/organizations/current/documents/{id}", document)
                        .with(fixtures.member(accountant.organizationId(), "OWNER")
                                .accessToken())
                        .exchange())
                .hasStatus(HttpStatus.NO_CONTENT);
    }

    private void act(Member member, UUID document, String decision) {
        assertThat(mvc.method(HttpMethod.POST)
                        .uri("/api/organizations/current/documents/{id}/{decision}", document, decision)
                        .with(member.accessToken())
                        .exchange())
                .hasStatus(HttpStatus.OK);
    }

    private MvcTestResult retry(Member member, UUID document) {
        return mvc.post()
                .uri("/api/organizations/current/documents/{id}/analysis/retry", document)
                .with(member.accessToken())
                .exchange();
    }

    /** Ends the document's run as failed, for good if a reason is given. */
    private void failFor(UUID document, String cannotBeAnalysed) {
        superuser.sql("""
                        update analysis_runs set status = 'FAILED', finished_at = now(), cannot_be_analysed = ?
                        where document_id = ?""").params(cannotBeAnalysed, document).update();
        superuser
                .sql("delete from analysis_queue where run_id in (select id from analysis_runs where document_id = ?)")
                .param(document)
                .update();
    }

    private List<String> runs(UUID document) {
        return superuser
                .sql("select status from analysis_runs where document_id = ? order by created_at, id")
                .param(document)
                .query(String.class)
                .list();
    }

    private List<String> steps(UUID document) {
        return superuser.sql("""
                        select s.step || ' ' || s.status || ' ' || coalesce(s.output::text, 'null') || ' ' || s.error
                        from analysis_steps s join analysis_runs r on r.id = s.run_id
                        where r.document_id = ? order by s.started_at""").param(document).query(String.class).list();
    }

    private int waiting(UUID document) {
        return superuser.sql("""
                        select count(*) from analysis_queue
                        where run_id in (select id from analysis_runs where document_id = ?)""").param(document).query(Integer.class).single();
    }

    private AnalysisWorker worker(AnalysisStep... steps) {
        return new AnalysisWorker(jdbc, rowLevelSecurity, transaction, new AnalysisPipeline(List.of(steps)), json);
    }

    private static AnalysisStep step(String id, Function<StepContext, Object> work) {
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
                return new StepDescription(StepDescription.Kind.CODE, "Stands for a step.", List.of(), List.of());
            }

            @Override
            public Object run(StepContext context) {
                return work.apply(context);
            }
        };
    }
}
