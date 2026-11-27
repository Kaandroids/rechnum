package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import java.io.IOException;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The assessment as a run meets it: an uploaded sample invoice, the worker as it is built. */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class AssessmentRunTest {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private AnalysisWorker worker;

    @Autowired
    private JsonMapper json;

    private DocumentFixtures fixtures;

    @BeforeEach
    void fixtures() {
        fixtures = new DocumentFixtures(mvc, superuser);
        // Runs other tests left waiting are not this test's to work.
        superuser.sql("delete from analysis_queue").update();
    }

    @Test
    void anInvoiceIsJudgedByRechnumsThresholdsAndTheDayItArrived() throws IOException {
        var assessed = assessedIn(fixtures.organization());

        assertThat(assessed.get("status").asString()).isEqualTo("ANALYSED");
        // Call B's values count too (ADR 0050), and call C's positions (ADR 0052): read with near certainty here.
        assertThat(assessed.get("average").asInt()).isEqualTo(99);
        assertThat(assessed.get("thresholds")).isEqualTo(json.readTree("{\"average\":85,\"minimum\":70}"));
        // The day itself is AssessmentTest's; here, that it is the document's own.
        assertThat(assessed.get("arrivedOn").asString())
                .isEqualTo(superuser
                        .sql("select (max(uploaded_at) at time zone 'Europe/Berlin')::date::text from documents")
                        .query(String.class)
                        .single());
        assertThat(assessed.at("/identity/invoiceNumber/confidence").asInt()).isEqualTo(100);
        assertThat(assessed.at("/identity/invoiceNumber/doubts").isEmpty()).isTrue();
        assertThat(assessed.at("/document/kind/confidence").asInt()).isEqualTo(100);
        // Not printed on the sample.
        assertThat(assessed.at("/sender/country").isNull()).isTrue();
    }

    @Test
    void anOrganizationThatSetItsOwnThresholdsIsJudgedByThoseAndNoOtherIs() throws IOException {
        var strict = fixtures.organization();
        superuser
                .sql("insert into analysis_thresholds (tenant_id, average, minimum) values (?, 95, 90)")
                .param(strict)
                .update();

        assertThat(assessedIn(strict).get("thresholds")).isEqualTo(json.readTree("{\"average\":95,\"minimum\":90}"));
        assertThat(assessedIn(fixtures.organization()).get("thresholds"))
                .isEqualTo(json.readTree("{\"average\":85,\"minimum\":70}"));
    }

    // A run that goes on takes over what an earlier run finished. The assessment is not among it: it was judged by
    // what the organization asked for then, and a changed threshold counts for what is analysed afterwards.
    @Test
    void aRunStartedAgainJudgesByTheThresholdsOfNowAndAsksTheModelNoSecondTime() throws IOException {
        var organization = fixtures.organization();
        var accountant = fixtures.member(organization, "ACCOUNTANT");
        var document = upload(accountant);
        worker.work();
        // As if the run had failed after its assessment.
        superuser
                .sql("update analysis_runs set status = 'FAILED' where document_id = ? and pipeline = 'DOCUMENT'")
                .param(document)
                .update();
        superuser
                .sql("insert into analysis_thresholds (tenant_id, average, minimum) values (?, 95, 90)")
                .param(organization)
                .update();

        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/analysis/retry", document)
                        .with(accountant.accessToken()))
                .hasStatus(HttpStatus.NO_CONTENT);
        worker.work();

        assertThat(superuser.sql("""
                                select s.output #>> '{thresholds,minimum}' from analysis_steps s
                                join analysis_runs r on r.id = s.run_id
                                where r.document_id = ? and s.step = 'assess' and r.status = 'DONE'""").param(document).query(String.class).single())
                .isEqualTo("90");
        // Each call once, in the first run: the run started again takes their answers over.
        assertThat(superuser.sql("""
                                select c.step from analysis_model_calls c join analysis_runs r on r.id = c.run_id
                                where r.document_id = ? and r.pipeline = 'DOCUMENT'""").param(document).query(String.class).list())
                .containsExactlyInAnyOrder("read", "amounts", "positions");
    }

    private UUID upload(DocumentFixtures.Member accountant) throws IOException {
        return fixtures.upload(
                accountant,
                "RE-2026-11-4711.pdf",
                new ClassPathResource("analysis/samples/RE-2026-11-4711_Kaiser_Buerobedarf.pdf")
                        .getContentAsByteArray());
    }

    private JsonNode assessedIn(UUID organization) throws IOException {
        var document = upload(fixtures.member(organization, "ACCOUNTANT"));

        worker.work();

        return json.readTree(
                superuser.sql("""
                        select s.output::text from analysis_steps s join analysis_runs r on r.id = s.run_id
                        where r.document_id = ? and s.step = 'assess' and s.status = 'DONE'""").param(document).query(String.class).single());
    }
}
