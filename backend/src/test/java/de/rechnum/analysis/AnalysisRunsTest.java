package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentTakenIn;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.assertj.MockMvcTester;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class AnalysisRunsTest {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private AnalysisRuns runs;

    private DocumentFixtures fixtures;

    @BeforeEach
    void fixtures() {
        fixtures = new DocumentFixtures(mvc, superuser);
    }

    @Test
    void aDocumentTakenInGetsARunThatWaitsForTheWorker() {
        var organization = fixtures.organization();
        var accountant = fixtures.member(organization, "ACCOUNTANT");

        var document = fixtures.upload(accountant, "RE-2026-11-4711.pdf", "%PDF-1.7 Rechnung RE-2026-11-4711");

        var run = superuser
                .sql("select id, tenant_id, status from analysis_runs where document_id = ?")
                .param(document)
                .query()
                .singleRow();
        assertThat(run).containsEntry("tenant_id", organization).containsEntry("status", "QUEUED");
        assertThat(superuser
                        .sql("select organization_id from analysis_queue where run_id = ? and available_at <= now()")
                        .param(run.get("id"))
                        .query(UUID.class)
                        .single())
                .isEqualTo(organization);
    }

    // Most exact copies are discarded: reading them would be paid for nothing (ADR 0039).
    @Test
    void anExactCopyGetsNoRun() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        fixtures.upload(accountant, "RE-2026-11-4711.pdf", "%PDF-1.7 the same bytes");

        var copy = fixtures.upload(accountant, "RE-2026-11-4711 (1).pdf", "%PDF-1.7 the same bytes");

        assertThat(runsOf(copy)).isZero();
    }

    @Test
    void aDocumentDeletedForGoodTakesItsRunsAndTheirPlaceInTheQueueWithIt() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        var document = fixtures.upload(accountant, "Newsletter.pdf", "%PDF-1.7 Newsletter November");
        var run = superuser
                .sql("select id from analysis_runs where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();

        superuser.sql("delete from documents where id = ?").param(document).update();

        assertThat(runsOf(document)).isZero();
        assertThat(superuser
                        .sql("select count(*) from analysis_queue where run_id = ?")
                        .param(run)
                        .query(Integer.class)
                        .single())
                .isZero();
    }

    // The run is committed with its document or not at all.
    @Test
    void aRunIsQueuedOnlyInsideTheTransactionOfItsDocument() {
        assertThatThrownBy(() -> runs.on(new DocumentTakenIn(UUID.randomUUID(), UUID.randomUUID(), false)))
                .isInstanceOf(IllegalStateException.class);
    }

    private int runsOf(UUID document) {
        return superuser
                .sql("select count(*) from analysis_runs where document_id = ?")
                .param(document)
                .query(Integer.class)
                .single();
    }
}
