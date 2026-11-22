package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.assertj.MockMvcTester;

/** The inspection as a run meets it: an uploaded file, read from where it is stored, by the worker as it is built. */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class FileInspectionRunTest {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private AnalysisWorker worker;

    private DocumentFixtures fixtures;

    @BeforeEach
    void fixtures() {
        fixtures = new DocumentFixtures(mvc, superuser);
        // Runs other tests left waiting are not this test's to work.
        superuser.sql("delete from analysis_queue").update();
    }

    @Test
    void anUploadedFileIsInspected() {
        var run = runOf(TestPdfs.withPages(List.of("Rechnung RE-2026-11-4711 " + UUID.randomUUID(), "")));

        worker.work();

        // The run goes on to the next step; what this one gave is what counts here.
        assertThat(superuser
                        .sql("select output::text from analysis_steps where run_id = ? and step = 'inspect'")
                        .param(run)
                        .query(String.class)
                        .single())
                .isEqualTo("{\"pages\": 2, \"encrypted\": false, \"pagesWithText\": [1]}");
    }

    @Test
    void anUploadedFileThatAsksForAPasswordIsNotTriedAgain() {
        var run = runOf(TestPdfs.lockedWithPassword());

        worker.work();

        assertThat(statusOf(run)).isEqualTo("FAILED");
        assertThat(superuser
                        .sql("select cannot_be_analysed from analysis_runs where id = ?")
                        .param(run)
                        .query(String.class)
                        .single())
                .isEqualTo("ENCRYPTED");
        assertThat(superuser
                        .sql("select attempt from analysis_steps where run_id = ? and step = 'inspect'")
                        .param(run)
                        .query(Integer.class)
                        .single())
                .isOne();
        assertThat(superuser
                        .sql("select count(*) from analysis_queue where run_id = ?")
                        .param(run)
                        .query(Integer.class)
                        .single())
                .isZero();
    }

    private UUID runOf(byte[] file) {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        var document = fixtures.upload(accountant, "RE-2026-11-4711.pdf", file);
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
}
