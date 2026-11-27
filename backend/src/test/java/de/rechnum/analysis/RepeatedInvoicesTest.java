package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.AuditTrail;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import java.io.IOException;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The same invoice in another file (#343): a real run of the worker on two sample files, the second the first scanned
 * again, with the recorded model.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class RepeatedInvoicesTest {

    private static final String INVOICE = "RE-2026-11-4711_Kaiser_Buerobedarf.pdf";
    private static final String AGAIN = "RE-2026-11-4711_Kaiser_Buerobedarf_neu_gescannt.pdf";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private AnalysisWorker worker;

    @Autowired
    private JsonMapper json;

    private DocumentFixtures fixtures;
    private UUID organization;
    private Member accountant;

    @BeforeEach
    void organization() {
        fixtures = new DocumentFixtures(mvc, superuser);
        // Runs other tests left waiting are not this test's to work.
        superuser.sql("delete from analysis_queue").update();
        organization = fixtures.organization();
        accountant = fixtures.member(organization, "ACCOUNTANT");
    }

    @Test
    void theSameInvoiceAgainGetsNoInvoiceAndAsksForActionNamingTheFirst() throws IOException {
        var first = analysed(INVOICE);
        var original = invoiceOf(first);

        var again = analysed(AGAIN);

        assertThat(invoices(again)).isZero();
        assertThat(invoices(first)).isOne();
        assertThat(superuser
                        .sql("select action_reason from documents where id = ?")
                        .param(again)
                        .query(String.class)
                        .single())
                .isEqualTo("REPEATS_INVOICE");
        var result = result(again);
        assertThat(result.get("state").asString()).isEqualTo("REPEATS_INVOICE");
        assertThat(result.get("invoiceId").asString()).isEqualTo(original.toString());
        assertThat(result.get("number").asString()).isEqualTo("RE-2026-11-4711");
        assertThat(result.get("sender").asString()).isEqualTo("Kaiser Bürobedarf GmbH");
        assertThat(result.get("repeatsGone").asBoolean()).isFalse();
        // To compare the two documents side by side.
        assertThat(result.get("repeatsDocumentId").asString()).isEqualTo(first.toString());
        var entry = analysedEntry(again);
        assertThat(entry.get("result").asString()).isEqualTo("REPEATS_INVOICE");
        assertThat(entry.get("repeats").asString()).isEqualTo(original.toString());
        // Nothing after the step is worked or paid for.
        assertThat(superuser.sql("""
                                select string_agg(s.step, ',') from analysis_steps s
                                join analysis_runs r on r.id = s.run_id where r.document_id = ?""").param(again).query(String.class).single())
                .doesNotContain("amounts", "locate", "assess");
        assertThat(AuditTrail.actions(superuser, organization)).containsOnlyOnce("invoice.created");
    }

    @Test
    void saysWhenTheInvoiceItRepeatsWentToTheTrashMeanwhile() throws IOException {
        var first = analysed(INVOICE);
        var again = analysed(AGAIN);

        discard(first);

        var result = result(again);
        assertThat(result.get("state").asString()).isEqualTo("REPEATS_INVOICE");
        assertThat(result.get("repeatsGone").asBoolean()).isTrue();
    }

    @Test
    void anInvoiceWhoseDocumentIsInTheTrashIsNotRepeated() throws IOException {
        discard(analysed(INVOICE));

        var again = analysed(AGAIN);

        assertThat(invoices(again)).isOne();
        assertThat(result(again).get("state").asString()).isEqualTo("INVOICE");
    }

    // The values as a person corrected them count: the first is now another invoice.
    @Test
    void aCorrectedNumberCounts() throws IOException {
        var original = invoiceOf(analysed(INVOICE));
        assertThat(mvc.patch()
                        .uri("/api/organizations/current/invoices/{id}/values", original)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"values\": {\"identity.invoiceNumber\": \"RE-2026-11-4712\"}}")
                        .with(accountant.accessToken()))
                .hasStatusOk();

        var again = analysed(AGAIN);

        assertThat(invoices(again)).isOne();
    }

    // Analysed again, the document is not taken for a repeat of its own invoice.
    @Test
    void aDocumentAnalysedAgainDoesNotRepeatItsOwnInvoice() throws IOException {
        var document = analysed(INVOICE);
        superuser
                .sql("update analysis_runs set status = 'FAILED' where document_id = ? and pipeline = 'DOCUMENT'")
                .param(document)
                .update();
        // A run goes on where the last one stopped: from the step on, as after a new version of it.
        superuser.sql("""
                        delete from analysis_steps where step in ('repeat', 'locate', 'assess')
                        and run_id in (select id from analysis_runs where document_id = ?)""").param(document).update();
        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/analysis/retry", document)
                        .with(accountant.accessToken()))
                .hasStatus(org.springframework.http.HttpStatus.NO_CONTENT);

        worker.work();

        assertThat(result(document).get("state").asString()).isEqualTo("INVOICE");
        assertThat(AuditTrail.actions(superuser, organization)).contains("invoice.analysed_again");
    }

    // The sender by the surest field both invoices have: one read without a VAT id is still the same sender.
    @Test
    void comparesTheSenderByAFieldBothInvoicesHave() throws IOException {
        var original = invoiceOf(analysed(INVOICE));
        superuser
                .sql("delete from invoice_fields where invoice_id = ? and field = 'sender.vatId'")
                .param(original)
                .update();

        assertThat(invoices(analysed(AGAIN))).isZero();
    }

    // Without a sender field both have, the sender cannot be told: the invoice is taken as new.
    @Test
    void anInvoiceWithoutASenderFieldInCommonIsNew() throws IOException {
        var original = invoiceOf(analysed(INVOICE));
        superuser.sql("""
                        delete from invoice_fields where invoice_id = ?
                        and field in ('sender.vatId', 'sender.taxNumber', 'sender.name')""").param(original).update();

        assertThat(invoices(analysed(AGAIN))).isOne();
    }

    // Two VAT ids that differ are two senders, whatever their names say.
    @Test
    void aDifferentVatIdIsAnotherSender() throws IOException {
        var original = invoiceOf(analysed(INVOICE));
        superuser
                .sql("update invoice_fields set value = 'DE811569869' where invoice_id = ? and field = 'sender.vatId'")
                .param(original)
                .update();

        assertThat(invoices(analysed(AGAIN))).isOne();
    }

    // A run started again looks anew: what an earlier run found may have changed meanwhile.
    @Test
    void aRunStartedAgainLooksForTheInvoiceAnew() throws IOException {
        var rescanned = analysed(AGAIN);
        var document = analysed(INVOICE);
        assertThat(invoices(document)).isZero();
        discard(rescanned);
        superuser
                .sql("update analysis_runs set status = 'FAILED' where document_id = ? and pipeline = 'DOCUMENT'")
                .param(document)
                .update();
        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/analysis/retry", document)
                        .with(accountant.accessToken()))
                .hasStatus(org.springframework.http.HttpStatus.NO_CONTENT);

        worker.work();

        assertThat(invoices(document)).isOne();
    }

    @Test
    void anotherOrganizationsInvoiceIsNotRepeated() throws IOException {
        analysed(INVOICE);
        organization = fixtures.organization();
        accountant = fixtures.member(organization, "ACCOUNTANT");

        var again = analysed(AGAIN);

        assertThat(invoices(again)).isOne();
    }

    private UUID analysed(String name) throws IOException {
        var document = fixtures.upload(
                accountant, name, new ClassPathResource("analysis/samples/" + name).getContentAsByteArray());
        worker.work();
        return document;
    }

    private void discard(UUID document) {
        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/discard", document)
                        .with(accountant.accessToken()))
                .hasStatusOk();
    }

    private UUID invoiceOf(UUID document) {
        return superuser
                .sql("select id from invoices where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
    }

    private long invoices(UUID document) {
        return superuser
                .sql("select count(*) from invoices where document_id = ?")
                .param(document)
                .query(Long.class)
                .single();
    }

    private JsonNode result(UUID document) {
        MvcTestResult answer = mvc.get()
                .uri("/api/organizations/current/documents/analysis?documentId={id}", document)
                .with(accountant.accessToken())
                .exchange();
        assertThat(answer).hasStatusOk();
        return json.readTree(answer.getResponse().getContentAsByteArray()).get(0);
    }

    private JsonNode analysedEntry(UUID document) {
        return json.readTree(superuser
                .sql("""
                        select new_value::text from audit_log
                        where tenant_id = ? and action = 'document.analysed' and target_id = ?
                        order by seq desc limit 1""")
                .params(organization, document)
                .query(String.class)
                .single());
    }
}
