package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import java.io.IOException;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import tools.jackson.databind.json.JsonMapper;

/** Call A as a run meets it: an uploaded sample document, the worker as it is built, the recorded model. */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class DocumentReadingRunTest {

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
    void anUploadedInvoiceIsReadAndTheCallIsRecorded() throws IOException {
        var run = runOf(sample("RE-2026-11-4711_Kaiser_Buerobedarf.pdf"));

        worker.work();

        assertThat(statusOf(run)).isEqualTo("DONE");
        assertThat(steps(run))
                .containsExactly(
                        "inspect DONE",
                        "read DONE",
                        "gate DONE",
                        "normalise DONE",
                        "repeat DONE",
                        "amounts DONE",
                        "normaliseAmounts DONE",
                        "positions DONE",
                        "normalisePositions DONE",
                        "locate DONE",
                        "assess DONE");
        assertThat(gate(run)).isEqualTo("INVOICE");
        var places = json.readTree(superuser
                .sql("select output::text from analysis_steps where run_id = ? and step = 'locate'")
                .param(run)
                .query(String.class)
                .single());
        assertThat(places.at("/identity/invoiceNumber/status").asString()).isEqualTo("FOUND");
        assertThat(places.at("/identity/invoiceNumber/page").asInt()).isOne();
        assertThat(places.at("/sender/country").isNull()).isTrue();
        var normalised = json.readTree(superuser
                .sql("select output::text from analysis_steps where run_id = ? and step = 'normalise'")
                .param(run)
                .query(String.class)
                .single());
        assertThat(normalised.at("/identity/invoiceDate/value").asString()).isEqualTo("2026-11-16");
        assertThat(normalised.at("/sender/vatId/value").asString()).isEqualTo("DE811111113");
        assertThat(normalised.at("/sender/street/value").asString()).isEqualTo("spitalerstraße 12");
        assertThat(normalised.at("/service/rule").asString()).isEqualTo("PERIOD");
        assertThat(normalised.at("/service/from").asString()).isEqualTo("2026-11-02");
        assertThat(normalised.at("/service/to").asString()).isEqualTo("2026-11-13");
        var read = json.readTree(superuser
                .sql("select output::text from analysis_steps where run_id = ? and step = 'read'")
                .param(run)
                .query(String.class)
                .single());
        assertThat(read.at("/document/kind/value").asString()).isEqualTo("RECHNUNG");
        assertThat(read.at("/identity/invoiceNumber/text").asString()).isEqualTo("RE-2026-11-4711");
        assertThat(read.at("/identity/invoiceNumber/page").asInt()).isOne();
        assertThat(read.at("/identity/invoiceNumber/label").asString()).isEqualTo("Rechnungsnummer");
        assertThat(read.at("/sender/name/text").asString()).isEqualTo("Kaiser Bürobedarf GmbH");
        assertThat(read.at("/recipient/name/text").asString()).isEqualTo("Muster GmbH");
        // Not printed, so not filled in from the German postcode.
        assertThat(read.at("/sender/country").isNull()).isTrue();
        assertThat(superuser.sql("""
                                select step || ' ' || prompt || ' v' || prompt_version || ' schema v' || schema_version
                                    || ' ' || model || ' ' || finish_reason
                                from analysis_model_calls where run_id = ?""").param(run).query(String.class).list())
                .containsExactlyInAnyOrder(
                        "read call-a v1 schema v1 recorded STOP",
                        "amounts call-b v1 schema v1 recorded STOP",
                        "positions call-c v1 schema v1 recorded STOP");
        var amounts = json.readTree(superuser
                .sql("select output::text from analysis_steps where run_id = ? and step = 'amounts'")
                .param(run)
                .query(String.class)
                .single());
        // As printed, nothing computed (ADR 0050).
        assertThat(amounts.at("/amounts/gross/text").asString()).isEqualTo("291,88 €");
        assertThat(amounts.at("/payment/iban/text").asString()).isEqualTo("DE89 3704 0044 0532 0130 00");
        var values = json.readTree(superuser
                .sql("select output::text from analysis_steps where run_id = ? and step = 'normaliseAmounts'")
                .param(run)
                .query(String.class)
                .single());
        // As data, with a due date the document prints (ADR 0050).
        assertThat(values.at("/amounts/gross/value").asString()).isEqualTo("291.88");
        assertThat(values.at("/payment/dueDate/value").asString()).isEqualTo("2026-11-30");
    }

    @Test
    void aDocumentThatIsNoInvoiceIsReadAsWhatItIs() throws IOException {
        var run = runOf(sample("Newsletter_November.pdf"));

        worker.work();

        assertThat(statusOf(run)).isEqualTo("DONE");
        assertThat(superuser
                        .sql(
                                "select output #>> '{document,kind,value}' from analysis_steps where run_id = ? and step = 'read'")
                        .param(run)
                        .query(String.class)
                        .single())
                .isEqualTo("SONSTIGES");
        // No invoice follows: the run is done at the gate, and the document is not worked any further, nor read by
        // call B, which would be paid for nothing (ADR 0050).
        assertThat(gate(run)).isEqualTo("NOT_AN_INVOICE");
        assertThat(steps(run)).containsExactly("inspect DONE", "read DONE", "gate DONE");
    }

    // With the recorded model only the sample documents have an answer. Asking again finds none either: the run
    // fails at once, and it is one a person may start again, not a document that cannot be analysed.
    @Test
    void aFileWithoutARecordedAnswerFailsItsRunAtOnce() {
        var run = runOf(TestPdfs.withPages(List.of("Rechnung RE-2026-11-4711 " + UUID.randomUUID())));

        worker.work();

        assertThat(statusOf(run)).isEqualTo("FAILED");
        assertThat(steps(run)).containsExactly("inspect DONE", "read FAILED");
        assertThat(superuser
                        .sql("select attempt || ' ' || coalesce(r.cannot_be_analysed, '-') from analysis_steps s"
                                + " join analysis_runs r on r.id = s.run_id where s.run_id = ? and s.step = 'read'")
                        .param(run)
                        .query(String.class)
                        .single())
                .isEqualTo("1 -");
    }

    private static byte[] sample(String name) throws IOException {
        return new ClassPathResource("analysis/samples/" + name).getContentAsByteArray();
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

    private String gate(UUID run) {
        return superuser
                .sql("select output ->> 'result' from analysis_steps where run_id = ? and step = 'gate'")
                .param(run)
                .query(String.class)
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
        return superuser
                .sql("select step || ' ' || status from analysis_steps where run_id = ? order by started_at")
                .param(run)
                .query(String.class)
                .list();
    }
}
