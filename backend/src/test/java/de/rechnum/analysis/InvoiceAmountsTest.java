package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import de.rechnum.tenancy.RowLevelSecurity;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;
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
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * An invoice with call B's values (ADR 0050): recorded by a run of the worker from the sample documents with the
 * recorded model, judged with them, and judged again with them when a person corrects a value.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class InvoiceAmountsTest {

    private static final String CASH_DISCOUNT = "Kaiser_RE-2026-11-4820_Skonto.pdf";
    private static final String WRONG_SUM = "Kaiser_RE-2026-11-4833_Rechenfehler.pdf";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private AnalysisWorker worker;

    @Autowired
    private AnalysisOutcome outcome;

    @Autowired
    private RowLevelSecurity rowLevelSecurity;

    @Autowired
    private TransactionTemplate transaction;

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
    void theInvoiceCarriesCallBsValuesTheValuesARuleComputedAndTheTaxCase() throws IOException {
        var invoice = detail(analysed(CASH_DISCOUNT));

        var gross = value(invoice, "amounts.gross");
        assertThat(gross.get("printed").asString()).isEqualTo("1.479,05 €");
        assertThat(gross.get("value").asString()).isEqualTo("1479.05");
        assertThat(gross.get("confidence").asInt()).isBetween(1, 100);
        assertThat(gross.get("place").isObject()).isTrue();
        // Read as data: the IBAN without its spaces.
        assertThat(value(invoice, "payment.iban").get("value").asString()).isEqualTo("DE89370400440532013000");
        var discount = invoice.get("computed")
                .valueStream()
                .filter(computed -> computed.get("field").asString().equals("payment.discountAmount"))
                .findFirst()
                .orElseThrow();
        assertThat(discount.get("value").asString()).isEqualTo("29.58");
        assertThat(discount.get("rule").asString()).isEqualTo("DISCOUNT_OF_TOTAL");
        assertThat(discount.get("from").valueStream().map(JsonNode::asString))
                .containsExactly("payment.discountRate", "amounts.gross");
        assertThat(invoice.at("/taxCase/taxCase").asString()).isEqualTo("REGULAR");
        assertThat(invoice.at("/taxCase/reasons/0/reason").asString()).isEqualTo("TAX_SHOWN");
        assertThat(invoice.get("status").asString()).isEqualTo("ANALYSED");
    }

    // A check of the amounts that fails asks for action, as a doubtful date does, and says on which values.
    @Test
    void aWrongSumAsksForAction() throws IOException {
        var invoice = detail(analysed(WRONG_SUM));

        assertThat(invoice.get("status").asString()).isEqualTo("ACTION_NEEDED");
        assertThat(value(invoice, "amounts.gross").get("doubts").valueStream().map(JsonNode::asString))
                .containsExactly("NET_AND_TAX_ARE_NOT_GROSS");
    }

    // Judged again with a person's corrections, call B's values are judged too: a correction elsewhere does not clear
    // their doubts, and one that makes a check fail asks for action.
    @Test
    void aCorrectionJudgesCallBsValuesAgain() throws IOException {
        var wrongSum = analysed(WRONG_SUM);
        change(wrongSum, "identity.customerNumber", "K-1");
        assertThat(detail(wrongSum).get("status").asString()).isEqualTo("ACTION_NEEDED");

        var cashDiscount = analysed(CASH_DISCOUNT);
        // After the printed due date of 18.12.2026.
        change(cashDiscount, "identity.invoiceDate", "20.12.2026");
        var invoice = detail(cashDiscount);
        assertThat(value(invoice, "payment.dueDate").get("doubts").valueStream().map(JsonNode::asString))
                .contains("DUE_BEFORE_THE_INVOICE_DATE");
        // A due date may be set so: information (ADR 0062).
        assertThat(value(invoice, "payment.dueDate").get("stops").isEmpty()).isTrue();
        assertThat(invoice.get("status").asString()).isEqualTo("ANALYSED");
    }

    // Call B lies between the repeat step and the run's end: another run of the same invoice may record it meanwhile.
    // Asked once more at the end, the run stops as repeating it, as the repeat step would have (ADR 0050).
    @Test
    void theSameInvoiceRecordedMeanwhileStopsTheRunAtItsEnd() throws IOException {
        // The second document's run went to its end while the first had no invoice yet: its repeat step found none.
        var again = analysed("RE-2026-11-4711_Kaiser_Buerobedarf_neu_gescannt.pdf");
        var run = runOf(again);
        superuser.sql("delete from invoices where document_id = ?").param(again).update();
        // Meanwhile the first document's run recorded the same invoice.
        var first = analysed("RE-2026-11-4711_Kaiser_Buerobedarf.pdf");
        var original = superuser
                .sql("select id from invoices where document_id = ?")
                .param(first)
                .query(UUID.class)
                .single();
        var given = given(run);

        transaction.executeWithoutResult(status -> rowLevelSecurity.inTenant(organization, () -> {
            outcome.record(organization, run, again, given);
            return null;
        }));

        assertThat(superuser
                        .sql("select count(*) from invoices where document_id = ?")
                        .param(again)
                        .query(Long.class)
                        .single())
                .isZero();
        // Kept with the run; the repeat step's output stays as the step gave it.
        assertThat(superuser
                        .sql("select repeats_invoice from analysis_runs where id = ?")
                        .param(run)
                        .query(UUID.class)
                        .single())
                .isEqualTo(original);
        assertThat(superuser
                        .sql("select output ->> 'result' from analysis_steps where run_id = ? and step = 'repeat'")
                        .param(run)
                        .query(String.class)
                        .single())
                .isEqualTo("NEW");
        // The inbox says the document repeats it, as for a repeat its step found.
        var result = json.readTree(mvc.get()
                        .uri("/api/organizations/current/documents/analysis?documentId={id}", again)
                        .with(accountant.accessToken())
                        .exchange()
                        .getResponse()
                        .getContentAsByteArray())
                .get(0);
        assertThat(result.get("state").asString()).isEqualTo("REPEATS_INVOICE");
        assertThat(result.get("invoiceId").asString()).isEqualTo(original.toString());
        assertThat(superuser
                        .sql("select action_reason from documents where id = ?")
                        .param(again)
                        .query(String.class)
                        .single())
                .isEqualTo("REPEATS_INVOICE");
    }

    // Two runs of the same invoice that end at once: the later one waits for the earlier's invoice and repeats it.
    @Test
    void twoRunsOfTheSameInvoiceEndingAtOnceRecordItOnce() throws Exception {
        var second = analysed("RE-2026-11-4711_Kaiser_Buerobedarf_neu_gescannt.pdf");
        superuser
                .sql("delete from invoices where document_id = ?")
                .param(second)
                .update();
        var first = analysed("RE-2026-11-4711_Kaiser_Buerobedarf.pdf");
        superuser.sql("delete from invoices where document_id = ?").param(first).update();
        var firstRun = runOf(first);
        var secondRun = runOf(second);
        var firstGiven = given(firstRun);
        var secondGiven = given(secondRun);
        var firstRecorded = new java.util.concurrent.CountDownLatch(1);
        var firstMayCommit = new java.util.concurrent.CountDownLatch(1);
        var pool = java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            var ending = pool.submit(() ->
                    transaction.executeWithoutResult(status -> rowLevelSecurity.inTenant(organization, () -> {
                        outcome.record(organization, firstRun, first, firstGiven);
                        firstRecorded.countDown();
                        try {
                            firstMayCommit.await();
                        } catch (InterruptedException e) {
                            throw new IllegalStateException(e);
                        }
                        return null;
                    })));
            firstRecorded.await();
            var other = pool.submit(() ->
                    transaction.executeWithoutResult(status -> rowLevelSecurity.inTenant(organization, () -> {
                        outcome.record(organization, secondRun, second, secondGiven);
                        return null;
                    })));
            // Long enough for the second to end without waiting, were it not held.
            Thread.sleep(500);
            firstMayCommit.countDown();
            ending.get(30, java.util.concurrent.TimeUnit.SECONDS);
            other.get(30, java.util.concurrent.TimeUnit.SECONDS);
        } finally {
            pool.shutdownNow();
        }

        assertThat(superuser
                        .sql("select count(*) from invoices where document_id = ?")
                        .param(second)
                        .query(Long.class)
                        .single())
                .isZero();
        assertThat(superuser
                        .sql("select repeats_invoice from analysis_runs where id = ?")
                        .param(secondRun)
                        .query(UUID.class)
                        .single())
                .isEqualTo(superuser
                        .sql("select id from invoices where document_id = ?")
                        .param(first)
                        .query(UUID.class)
                        .single());
    }

    private UUID runOf(UUID document) {
        return superuser
                .sql("select id from analysis_runs where document_id = ? and pipeline = 'DOCUMENT'")
                .param(document)
                .query(UUID.class)
                .single();
    }

    private Map<String, JsonNode> given(UUID run) {
        var given = new HashMap<String, JsonNode>();
        superuser
                .sql("select step, output::text as output from analysis_steps where run_id = ? and status = 'DONE'")
                .param(run)
                .query((row, number) -> given.put(row.getString("step"), json.readTree(row.getString("output"))))
                .list();
        return given;
    }

    private UUID analysed(String sample) throws IOException {
        var document = fixtures.upload(
                accountant, sample, new ClassPathResource("analysis/samples/" + sample).getContentAsByteArray());
        worker.work();
        // The accounts' doubts aside, as a person clears them: this is about the reading (ADR 0053).
        fixtures.accountsRight(document);
        return document;
    }

    private JsonNode detail(UUID document) {
        var id = superuser
                .sql("select id from invoices where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
        return json.readTree(mvc.get()
                .uri("/api/organizations/current/invoices/{id}", id)
                .with(accountant.accessToken())
                .exchange()
                .getResponse()
                .getContentAsByteArray());
    }

    private void change(UUID document, String field, String text) {
        var id = superuser
                .sql("select id from invoices where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
        assertThat(mvc.patch()
                        .uri("/api/organizations/current/invoices/{id}/values", id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"values\": {\"" + field + "\": \"" + text + "\"}}")
                        .with(accountant.accessToken()))
                .hasStatusOk();
    }

    private static JsonNode value(JsonNode invoice, String field) {
        return invoice.get("values")
                .valueStream()
                .filter(value -> value.get("field").asString().equals(field))
                .findFirst()
                .orElseThrow(() -> new AssertionError("No value " + field));
    }
}
