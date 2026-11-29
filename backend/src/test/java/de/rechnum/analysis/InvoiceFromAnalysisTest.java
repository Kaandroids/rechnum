package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.AuditTrail;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import de.rechnum.document.Documents;
import de.rechnum.tenancy.RowLevelSecurity;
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
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** What a run leaves behind: an uploaded sample document, the worker as it is built, the recorded model. */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class InvoiceFromAnalysisTest {

    private static final String INVOICE = "RE-2026-11-4711_Kaiser_Buerobedarf.pdf";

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
    private AnalysisPipeline documentPipeline;

    @Autowired
    private AnalysisOutcome outcome;

    private DocumentFixtures fixtures;
    private UUID organization;
    private Member accountant;

    @BeforeEach
    void fixtures() {
        fixtures = new DocumentFixtures(mvc, superuser);
        // Runs other tests left waiting are not this test's to work.
        superuser.sql("delete from analysis_queue").update();
        organization = fixtures.organization();
        accountant = fixtures.member(organization, "ACCOUNTANT");
    }

    @Test
    void aDocumentThatPassesTheGateGetsItsInvoiceWithEachValueAndItsEvidence() throws IOException {
        var document = upload(INVOICE);

        worker.work();

        assertThat(superuser
                        .sql("""
                                select status || ' ' || average_confidence || ' ' || average_threshold || ' '
                                    || minimum_threshold
                                from invoices where tenant_id = ? and document_id = ?""")
                        .params(organization, document)
                        .query(String.class)
                        .list())
                .containsExactly("ANALYSED 99 85 70");
        assertThat(field(document, "identity.invoiceNumber")).isEqualTo("RE-2026-11-4711|RE-2026-11-4711|100|{}|1");
        // As printed, and as the data it is.
        assertThat(field(document, "identity.invoiceDate")).startsWith("16.11.2026|2026-11-16|100|{}|1");
        assertThat(field(document, "sender.street")).startsWith("Spitalerstraße 12|spitalerstraße 12|");
        // Not printed as values: the model's answer, and no place.
        assertThat(field(document, "document.kind")).isEqualTo("-|RECHNUNG|100|{}|-");
        assertThat(field(document, "document.severalDocuments")).isEqualTo("-|false|100|{}|-");
        // Not printed on the sample: no value is made up.
        assertThat(fields(document)).doesNotContain("sender.country", "identity.deliveryDate");
        assertThat(superuser.sql("""
                                select x > 0 and y > 0 and width > 0 and height > 0 from invoice_fields f
                                join invoices i on i.id = f.invoice_id
                                where i.document_id = ? and f.field = 'identity.invoiceNumber'""").param(document).query(Boolean.class).single())
                .isTrue();
    }

    @Test
    void theInvoiceAndTheAnalysisAreInTheAuditLogWithoutAPerson() throws IOException {
        var document = upload(INVOICE);

        worker.work();

        assertThat(AuditTrail.actions(superuser, organization))
                // The assignment of its accounts follows the reading, in a run of its own.
                .containsExactly(
                        "document.uploaded", "invoice.created", "document.analysed", "invoice.accounts_assigned");
        var created = entry("invoice.created");
        assertThat(created.at("/actor").isNull()).isTrue();
        assertThat(created.at("/target_type").asString()).isEqualTo("invoice");
        assertThat(created.at("/new_value/document").asString()).isEqualTo(document.toString());
        assertThat(created.at("/new_value/status").asString()).isEqualTo("ANALYSED");
        // Over call A's and call B's values, as printed: the sample's lowest confidences are call B's (ADR 0050).
        assertThat(created.at("/new_value/averageConfidence").asInt()).isEqualTo(99);
        assertThat(created.at("/new_value/minimumThreshold").asInt()).isEqualTo(70);
        assertThat(created.at("/new_value/values/identity.invoiceDate"))
                .isEqualTo(json.readTree("{\"confidence\":100,\"doubts\":[]}"));
        var analysed = entry("document.analysed");
        assertThat(analysed.at("/actor").isNull()).isTrue();
        assertThat(analysed.at("/target_id").asString()).isEqualTo(document.toString());
        assertThat(analysed.at("/new_value/result").asString()).isEqualTo("INVOICE");
        assertThat(analysed.at("/new_value/kind").asString()).isEqualTo("RECHNUNG");
        assertThat(analysed.at("/new_value/status").asString()).isEqualTo("ANALYSED");
        assertThat(analysed.at("/new_value/invoice").asString())
                .isEqualTo(created.at("/target_id").asString());
        assertThat(analysed.at("/new_value/model").asString()).isEqualTo("recorded");
        assertThat(analysed.at("/new_value/prompt").asString()).isEqualTo("call-a");
        assertThat(analysed.at("/new_value/promptVersion").asInt()).isEqualTo(DocumentReading.VERSION);
        // What the amounts came from as well (ADR 0050).
        assertThat(analysed.at("/new_value/amountsPrompt").asString()).isEqualTo("call-b");
        assertThat(analysed.at("/new_value/amountsPromptVersion").asInt()).isEqualTo(AmountReading.VERSION);
    }

    // An invoice date after its arrival may be a date written ahead: marked, it stops nothing (ADR 0062).
    @Test
    void anInvoiceWithADoubtfulValueNamesTheValue() throws IOException {
        var document = upload(INVOICE);
        // As if it had arrived before the day it is dated.
        superuser
                .sql("update documents set uploaded_at = '2026-11-10T09:00:00Z' where id = ?")
                .param(document)
                .update();

        worker.work();

        assertThat(superuser
                        .sql("select status from invoices where document_id = ?")
                        .param(document)
                        .query(String.class)
                        .single())
                .isEqualTo("ANALYSED");
        assertThat(field(document, "identity.invoiceDate"))
                .startsWith("16.11.2026|2026-11-16|100|{AFTER_THE_DOCUMENT_ARRIVED}|");
        assertThat(entry("document.analysed").at("/new_value/status").asString())
                .isEqualTo("ANALYSED");
    }

    @Test
    void aDocumentTheGateStopsGetsNoInvoiceAndTheAuditLogSaysWhy() throws IOException {
        upload("Newsletter_November.pdf");

        worker.work();

        assertThat(superuser
                        .sql("select count(*) from invoices where tenant_id = ?")
                        .param(organization)
                        .query(Long.class)
                        .single())
                .isZero();
        assertThat(AuditTrail.actions(superuser, organization))
                .containsExactly("document.uploaded", "document.analysed");
        var analysed = entry("document.analysed");
        assertThat(analysed.at("/new_value/result").asString()).isEqualTo("NOT_AN_INVOICE");
        assertThat(analysed.at("/new_value/kind").asString()).isEqualTo("SONSTIGES");
        assertThat(analysed.at("/new_value/invoice").isMissingNode()).isTrue();
        // Not read by call B, so none of its prompt.
        assertThat(analysed.at("/new_value/amountsPrompt").isMissingNode()).isTrue();
    }

    // A document never has a second invoice: a later run gives the one it has its values.
    @Test
    void aLaterRunUpdatesTheInvoiceInsteadOfCreatingASecond() throws IOException {
        var document = upload(INVOICE);
        worker.work();
        var invoice = superuser
                .sql("select id from invoices where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
        // As if the run had failed after its invoice, and the organization had become stricter since.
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

        assertThat(superuser
                        .sql("select id || ' ' || minimum_threshold from invoices where document_id = ?")
                        .param(document)
                        .query(String.class)
                        .list())
                .containsExactly(invoice + " 90");
        assertThat(fields(document)).doesNotHaveDuplicates().contains("identity.invoiceNumber");
        assertThat(AuditTrail.actions(superuser, organization))
                .containsExactly(
                        "document.uploaded",
                        "invoice.created",
                        "document.analysed",
                        "invoice.accounts_assigned",
                        "document.analysis_retried",
                        "invoice.analysed_again",
                        // The same positions, counterparty and tax case: no new assignment.
                        "document.analysed");
        var again = entry("invoice.analysed_again");
        assertThat(again.at("/target_id").asString()).isEqualTo(invoice.toString());
        assertThat(again.at("/old_value/minimumThreshold").asInt()).isEqualTo(70);
        assertThat(again.at("/new_value/minimumThreshold").asInt()).isEqualTo(90);
        // The same values read again: the same proof.
        assertThat(again.at("/new_value/valuesHash")).isEqualTo(again.at("/old_value/valuesHash"));
        assertThat(again.at("/new_value/status").asString()).isEqualTo("ANALYSED");
    }

    // What was read is personal data: names, addresses, tax ids. The log cannot be changed and outlives a document
    // deleted for good, so it keeps the proof of the values and never the values (GDPR Art. 17).
    @Test
    void theAuditLogKeepsTheHashOfTheValuesAndNoValue() throws IOException {
        var document = upload(INVOICE);
        superuser
                .sql("update documents set uploaded_at = '2026-11-10T09:00:00Z' where id = ?")
                .param(document)
                .update();

        worker.work();

        var log = superuser
                .sql("select string_agg(coalesce(old_value::text, '') || coalesce(new_value::text, ''), ' ')"
                        + " from audit_log where tenant_id = ? and action <> 'document.uploaded'")
                .param(organization)
                .query(String.class)
                .single();
        assertThat(log)
                .doesNotContainIgnoringCase("Kaiser")
                .doesNotContain("RE-2026-11-4711", "2026-11-16", "DE811111113", "Muster", "20095");
        var created = entry("invoice.created");
        // Why a value is doubtful says nothing of the value.
        assertThat(created.at("/new_value/values/identity.invoiceDate/doubts").toString())
                .isEqualTo("[\"AFTER_THE_DOCUMENT_ARRIVED\"]");
        assertThat(created.at("/new_value/valuesHash").asString())
                .matches("[0-9a-f]{64}")
                .isEqualTo(superuser
                        .sql("select values_hash from invoices where document_id = ?")
                        .param(document)
                        .query(String.class)
                        .single());
    }

    // A period printed as one line has no printed end of its own: the rules of the normalisation found when the
    // service was, and the invoice keeps it.
    @Test
    void theInvoiceSaysWhenTheServiceWasProvided() throws IOException {
        var document = upload(INVOICE);

        worker.work();

        assertThat(superuser.sql("""
                                select concat_ws(' ', coalesce(service_date::text, '-'), service_from, service_to,
                                                 service_rule)
                                from invoices where document_id = ?""").param(document).query(String.class).single())
                .isEqualTo("- 2026-11-02 2026-11-13 PERIOD");
    }

    // With the run's end or not at all (ADR 0042): a worker that lost its run while it wrote the end, to a discard
    // or to another worker, finds so when it lets go of the run, and nothing it wrote is kept.
    @Test
    void aWorkerThatLostItsRunLeavesNoInvoiceAndNoAuditEntry() throws IOException {
        var document = upload(INVOICE);
        var losing = new AnalysisWorker(
                jdbc,
                rowLevelSecurity,
                transaction,
                List.of(new AnalysisPipeline(
                        documentPipeline.kind(), documentPipeline.steps(), (organizationId, run, documentId, given) -> {
                            outcome.record(organizationId, run, documentId, given);
                            superuser
                                    .sql("delete from analysis_queue where run_id = ?")
                                    .param(run)
                                    .update();
                        })),
                json,
                documents);

        losing.work();

        assertThat(invoicesOf(document)).isZero();
        assertThat(AuditTrail.actions(superuser, organization)).containsExactly("document.uploaded");
    }

    @Test
    void anInvoiceGoesWithItsDocumentWhenThatIsDeletedForGood() throws IOException {
        var document = upload(INVOICE);
        worker.work();
        assertThat(invoicesOf(document)).isOne();
        var owner = fixtures.member(organization, "OWNER");
        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/discard", document)
                        .with(owner.accessToken()))
                .hasStatusOk();

        assertThat(mvc.delete()
                        .uri("/api/organizations/current/documents/{id}", document)
                        .with(owner.accessToken()))
                .hasStatus2xxSuccessful();

        assertThat(invoicesOf(document)).isZero();
        assertThat(superuser
                        .sql("select count(*) from invoice_fields where tenant_id = ?")
                        .param(organization)
                        .query(Long.class)
                        .single())
                .isZero();
    }

    private UUID upload(String sample) throws IOException {
        return fixtures.upload(
                accountant, sample, new ClassPathResource("analysis/samples/" + sample).getContentAsByteArray());
    }

    private long invoicesOf(UUID document) {
        return superuser
                .sql("select count(*) from invoices where document_id = ?")
                .param(document)
                .query(Long.class)
                .single();
    }

    private List<String> fields(UUID document) {
        return superuser
                .sql(
                        "select f.field from invoice_fields f join invoices i on i.id = f.invoice_id where i.document_id = ?")
                .param(document)
                .query(String.class)
                .list();
    }

    /** A value as {@code printed|value|confidence|doubts|page}, with {@code -} for what is missing. */
    private String field(UUID document, String field) {
        return superuser.sql("""
                        select concat_ws('|', coalesce(f.printed, '-'), coalesce(f.value, '-'), f.confidence,
                                         f.doubts::text, coalesce(f.page::text, '-'))
                        from invoice_fields f join invoices i on i.id = f.invoice_id
                        where i.document_id = ? and f.field = ?""").params(document, field).query(String.class).single();
    }

    /** The organization's last entry of the action. */
    private JsonNode entry(String action) {
        return json.readTree(superuser
                .sql("""
                        select jsonb_build_object('actor', actor_user_id, 'target_type', target_type,
                                                  'target_id', target_id, 'old_value', old_value,
                                                  'new_value', new_value)::text
                        from audit_log where tenant_id = ? and action = ? order by seq desc limit 1""")
                .params(organization, action)
                .query(String.class)
                .single());
    }
}
