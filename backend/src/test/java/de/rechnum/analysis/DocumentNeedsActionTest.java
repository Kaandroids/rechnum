package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import de.rechnum.document.Documents;
import de.rechnum.tenancy.RowLevelSecurity;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * A document the gate stopped asks for a person's action in the inbox and says why (ADR 0043), as the inbox's API shows
 * it: an uploaded sample document, the worker as it is built, the recorded model.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class DocumentNeedsActionTest {

    private static final String DOCUMENTS = "/api/organizations/current/documents";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private AnalysisWorker worker;

    @Autowired
    private JsonMapper json;

    @Autowired
    private Documents documents;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private RowLevelSecurity rowLevelSecurity;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private Gate gate;

    @Autowired
    private AnalysisOutcome outcome;

    private DocumentFixtures fixtures;
    private Member accountant;

    @BeforeEach
    void fixtures() {
        fixtures = new DocumentFixtures(mvc, superuser);
        // Runs other tests left waiting are not this test's to work.
        superuser.sql("delete from analysis_queue").update();
        accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
    }

    @Test
    void aDocumentThatIsNoInvoiceAsksForActionAndSaysWhy() throws IOException {
        var document = upload("Newsletter_November.pdf");

        worker.work();

        var attention = page("ATTENTION");
        assertThat(attention.findValues("id")).extracting(JsonNode::asString).containsExactly(document.toString());
        assertThat(attention.at("/documents/0/actionReason").asString()).isEqualTo("NOT_AN_INVOICE");
        // Not in doubt as a copy: the two are apart, and each clears in its own way.
        assertThat(attention.at("/documents/0/state").asString()).isEqualTo("RECEIVED");
        assertThat(counts().get("attention").asLong()).isOne();
        assertThat(one(document).get("actionReason").asString()).isEqualTo("NOT_AN_INVOICE");
    }

    @Test
    void aDocumentThatBecameAnInvoiceAsksForNothing() throws IOException {
        var document = upload("RE-2026-11-4711_Kaiser_Buerobedarf.pdf");

        worker.work();

        assertThat(one(document).get("actionReason").isNull()).isTrue();
        assertThat(page("ATTENTION").get("documents").isEmpty()).isTrue();
        assertThat(counts().get("attention").asLong()).isZero();
    }

    // One invoice cannot stand for a file of several: it is to be uploaded one by one.
    @Test
    void aFileOfSeveralDocumentsAsksForActionAndSaysSo() {
        var document = fixtures.upload(accountant, "Stapel.pdf", "%PDF-1.7 " + UUID.randomUUID());
        var run = runOf(document);
        // The call A that read it, as the audit entry of the analysis names it.
        superuser.sql("""
                        insert into analysis_model_calls
                            (tenant_id, run_id, step, prompt, prompt_version, schema_version, model, duration_ms)
                        select tenant_id, id, 'read', 'call-a', 1, 1, 'recorded', 1 from analysis_runs where id = ?""").param(run).update();
        var reading = new AnalysisStep() {
            @Override
            public String id() {
                return "read";
            }

            @Override
            public int version() {
                return 1;
            }

            @Override
            public StepDescription description() {
                return new StepDescription(StepDescription.Kind.AI, "Reads.", List.of(), List.of());
            }

            @Override
            public Object run(StepContext context) {
                return Map.of(
                        "document",
                        Map.of(
                                "kind", Map.of("value", "RECHNUNG", "confidence", 100),
                                "severalDocuments", Map.of("value", true, "confidence", 100)));
            }
        };

        new AnalysisWorker(
                        jdbc,
                        rowLevelSecurity,
                        transaction,
                        List.of(new AnalysisPipeline(AnalysisPipeline.Kind.DOCUMENT, List.of(reading, gate), outcome)),
                        json,
                        documents)
                .work();

        assertThat(one(document).get("actionReason").asString()).isEqualTo("SEVERAL_DOCUMENTS");
        assertThat(page("ATTENTION").findValues("id"))
                .extracting(JsonNode::asString)
                .contains(document.toString());
    }

    // A later run that lets the document through clears what an earlier one said, whatever made it change its mind.
    @Test
    void aLaterRunThatLetsTheDocumentThroughNoLongerAsksForAction() throws IOException {
        var document = upload("RE-2026-11-4711_Kaiser_Buerobedarf.pdf");
        worker.work();
        // As if an earlier run had stopped it, and then failed.
        superuser
                .sql("update documents set action_reason = 'NOT_AN_INVOICE' where id = ?")
                .param(document)
                .update();
        superuser
                .sql("update analysis_runs set status = 'FAILED' where document_id = ? and pipeline = 'DOCUMENT'")
                .param(document)
                .update();
        assertThat(counts().get("attention").asLong()).isOne();

        assertThat(mvc.post().uri(DOCUMENTS + "/{id}/analysis/retry", document).with(accountant.accessToken()))
                .hasStatus(HttpStatus.NO_CONTENT);
        worker.work();

        assertThat(one(document).get("actionReason").isNull()).isTrue();
        assertThat(counts().get("attention").asLong()).isZero();
    }

    // In the trash it asks for nothing; restored, it asks again for what it was stopped for.
    @Test
    void aDocumentInTheTrashIsNotInTheAttentionViewAndKeepsItsReason() throws IOException {
        var document = upload("Newsletter_November.pdf");
        worker.work();

        assertThat(mvc.post().uri(DOCUMENTS + "/{id}/discard", document).with(accountant.accessToken()))
                .hasStatusOk()
                .bodyJson()
                .extractingPath("$.actionReason")
                .isEqualTo("NOT_AN_INVOICE");

        assertThat(counts().get("attention").asLong()).isZero();
        assertThat(page("TRASH").at("/documents/0/actionReason").asString()).isEqualTo("NOT_AN_INVOICE");

        assertThat(mvc.post().uri(DOCUMENTS + "/{id}/restore", document).with(accountant.accessToken()))
                .hasStatusOk();

        assertThat(page("ATTENTION").at("/documents/0/actionReason").asString()).isEqualTo("NOT_AN_INVOICE");
        assertThat(counts().get("attention").asLong()).isOne();
    }

    private UUID upload(String sample) throws IOException {
        return fixtures.upload(
                accountant, sample, new ClassPathResource("analysis/samples/" + sample).getContentAsByteArray());
    }

    private UUID runOf(UUID document) {
        return superuser
                .sql("select id from analysis_runs where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
    }

    private JsonNode page(String view) {
        return get(DOCUMENTS + "?view=" + view);
    }

    private JsonNode counts() {
        return get(DOCUMENTS + "/counts");
    }

    private JsonNode one(UUID document) {
        return get(DOCUMENTS + "/" + document);
    }

    private JsonNode get(String uri) {
        var result = mvc.get().uri(uri).with(accountant.accessToken()).exchange();
        assertThat(result).hasStatusOk();
        return json.readTree(result.getResponse().getContentAsByteArray());
    }
}
