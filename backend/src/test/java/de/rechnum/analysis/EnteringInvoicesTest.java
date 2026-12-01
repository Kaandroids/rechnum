package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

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
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * A person enters the invoice of a document the analysis cannot read (#348, ADR 0049): through the API, after real runs
 * of the worker.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class EnteringInvoicesTest {

    private static final String KAISER = """
            {"documentId": "%s", "values": {
              "identity.invoiceNumber": "RE-2026-11-4711", "identity.invoiceDate": "16.11.2026",
              "sender.name": " Kaiser Bürobedarf GmbH ", "sender.vatId": "DE123456788", "recipient.name": ""}}""";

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
    private UUID locked;

    @BeforeEach
    void aDocumentThatCannotBeAnalysed() {
        fixtures = new DocumentFixtures(mvc, superuser);
        // Runs other tests left waiting are not this test's to work.
        superuser.sql("delete from analysis_queue").update();
        organization = fixtures.organization();
        accountant = fixtures.member(organization, "ACCOUNTANT");
        locked = fixtures.upload(accountant, "Verschluesselt.pdf", TestPdfs.lockedWithPassword());
        worker.work();
    }

    @Test
    void entersTheInvoiceJudgedByTheRulesAndNamesWhoEnteredIt() {
        var answer = enter(KAISER.formatted(locked));

        assertThat(answer).hasStatus(HttpStatus.CREATED);
        var invoice = json.readTree(answer.getResponse().getContentAsByteArray());
        assertThat(value(invoice, "identity.invoiceNumber").get("printed").asString())
                .isEqualTo("RE-2026-11-4711");
        assertThat(value(invoice, "identity.invoiceDate").get("value").asString())
                .isEqualTo("2026-11-16");
        // Stripped, as typed text is everywhere.
        assertThat(value(invoice, "sender.name").get("printed").asString()).isEqualTo("Kaiser Bürobedarf GmbH");
        assertThat(value(invoice, "sender.name").get("confidence").asInt()).isEqualTo(100);
        assertThat(invoice.get("changes")
                        .valueStream()
                        .map(change -> change.get("field").asString()))
                .containsExactlyInAnyOrder(
                        "identity.invoiceNumber", "identity.invoiceDate", "sender.name", "sender.vatId");
        var entry = json.readTree(
                superuser.sql("""
                        select jsonb_build_object('actor', actor_user_id, 'new_value', new_value)::text
                        from audit_log where tenant_id = ? and action = 'invoice.created'""").param(organization).query(String.class).single());
        assertThat(entry.at("/actor").asString()).isEqualTo(accountant.userId().toString());
        assertThat(entry.at("/new_value/enteredByHand").asBoolean()).isTrue();
        assertThat(entry.toString()).doesNotContain("RE-2026-11-4711", "Kaiser");
        var result = result(locked);
        assertThat(result.get("state").asString()).isEqualTo("INVOICE");
        assertThat(result.get("number").asString()).isEqualTo("RE-2026-11-4711");
    }

    // Entered, not changed without a reason: the invoice and its values say so, and a later change is a change.
    @Test
    void saysTheInvoiceWasEnteredByHandAndALaterChangeIsAChange() throws IOException {
        var invoice =
                json.readTree(enter(KAISER.formatted(locked)).getResponse().getContentAsByteArray());
        var id = invoice.get("id").asString();
        assertThat(invoice.get("enteredByHand").asBoolean()).isTrue();
        assertThat(invoice.get("changes")
                        .valueStream()
                        .map(change -> change.get("enteredByHand").asBoolean()))
                .containsOnly(true);

        assertThat(mvc.patch()
                        .uri("/api/organizations/current/invoices/{id}/values", id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"values\": {\"identity.invoiceNumber\": \"RE-2026-11-4712\"}}")
                        .with(accountant.accessToken()))
                .hasStatusOk();
        var changed = json.readTree(mvc.get()
                .uri("/api/organizations/current/invoices/{id}", id)
                .with(accountant.accessToken())
                .exchange()
                .getResponse()
                .getContentAsByteArray());
        assertThat(changed.get("enteredByHand").asBoolean()).isTrue();
        assertThat(changed.get("changes")
                        .valueStream()
                        .filter(change -> change.get("field").asString().equals("identity.invoiceNumber"))
                        .map(change -> change.get("enteredByHand").asBoolean()))
                .containsExactly(false);

        var read = fixtures.upload(
                accountant,
                "RE-2026-11-4711_Kaiser_Buerobedarf.pdf",
                new ClassPathResource("analysis/samples/RE-2026-11-4711_Kaiser_Buerobedarf.pdf")
                        .getContentAsByteArray());
        worker.work();
        var analysed = superuser
                .sql("select id from invoices where document_id = ?")
                .param(read)
                .query(UUID.class)
                .single();
        assertThat(json.readTree(mvc.get()
                                .uri("/api/organizations/current/invoices/{id}", analysed)
                                .with(accountant.accessToken())
                                .exchange()
                                .getResponse()
                                .getContentAsByteArray())
                        .get("enteredByHand")
                        .asBoolean())
                .isFalse();
    }

    // The rules apply to what is typed as to what is read: a day that does not exist needs a look.
    @Test
    void aValueTheRulesDoubtAsksForAction() {
        var answer = enter("""
                {"documentId": "%s", "values": {
                  "identity.invoiceNumber": "RE-1", "identity.invoiceDate": "31.02.2026", "sender.name": "Kaiser"}}""".formatted(locked));

        assertThat(answer).hasStatus(HttpStatus.CREATED);
        var invoice = json.readTree(answer.getResponse().getContentAsByteArray());
        assertThat(invoice.get("status").asString()).isEqualTo("ACTION_NEEDED");
    }

    // Changed afterwards as any invoice, judged from the same empty reading.
    @Test
    void anInvoiceEnteredByHandIsChangedAsAnyOther() {
        var invoice = json.readTree(
                        enter(KAISER.formatted(locked)).getResponse().getContentAsByteArray())
                .get("id")
                .asString();

        assertThat(mvc.patch()
                        .uri("/api/organizations/current/invoices/{id}/values", invoice)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"values\": {\"identity.invoiceNumber\": \"RE-2026-11-4712\"}}")
                        .with(accountant.accessToken()))
                .hasStatusOk();
    }

    @Test
    void needsTheNumberTheDateAndTheSendersName() {
        assertThat(enter("""
                        {"documentId": "%s", "values": {"identity.invoiceNumber": "RE-1", "sender.name": "Kaiser"}}""".formatted(locked))).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(enter("""
                        {"documentId": "%s", "values": {
                          "identity.invoiceNumber": "RE-1", "identity.invoiceDate": "16.11.2026",
                          "sender.name": "Kaiser", "document.kind": "MAHNUNG"}}""".formatted(locked))).hasStatus(HttpStatus.BAD_REQUEST);
        // A VAT rate that is no rate in percent (#526).
        assertThat(enter("""
                        {"documentId": "%s", "values": {
                          "identity.invoiceNumber": "RE-1", "identity.invoiceDate": "16.11.2026",
                          "sender.name": "Kaiser", "amounts.rates[0].rate": "neunzehn"}}""".formatted(locked))).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(invoices(locked)).isZero();
    }

    @Test
    void entersOnlyWhatTheAnalysisCannotReadAndOnlyOnce() throws IOException {
        assertThat(enter(KAISER.formatted(locked))).hasStatus(HttpStatus.CREATED);
        assertThat(enter(KAISER.formatted(locked))).hasStatus(HttpStatus.CONFLICT);

        var read = fixtures.upload(
                accountant,
                "RE-2026-11-4711_Kaiser_Buerobedarf.pdf",
                new ClassPathResource("analysis/samples/RE-2026-11-4711_Kaiser_Buerobedarf.pdf")
                        .getContentAsByteArray());
        // Not while it is being analysed, nor once the analysis read it.
        assertThat(enter(KAISER.formatted(read))).hasStatus(HttpStatus.CONFLICT);
        worker.work();
        assertThat(enter(KAISER.formatted(read))).hasStatus(HttpStatus.CONFLICT);
    }

    // A file of several documents that holds only one invoice after all is entered by hand (ADR 0049).
    @Test
    void entersTheInvoiceOfAFileTakenForSeveralDocuments() throws IOException {
        var newsletter = fixtures.upload(
                accountant,
                "Newsletter_November.pdf",
                new ClassPathResource("analysis/samples/Newsletter_November.pdf").getContentAsByteArray());
        worker.work();
        superuser.sql("""
                        update analysis_steps set output = '{"result": "SEVERAL_DOCUMENTS"}'
                        where step = 'gate' and run_id in (select id from analysis_runs where document_id = ?)""").param(newsletter).update();
        superuser
                .sql("update documents set action_reason = 'SEVERAL_DOCUMENTS' where id = ?")
                .param(newsletter)
                .update();

        assertThat(enter(KAISER.formatted(newsletter))).hasStatus(HttpStatus.CREATED);
        assertThat(superuser
                        .sql("select action_reason is null from documents where id = ?")
                        .param(newsletter)
                        .query(Boolean.class)
                        .single())
                .isTrue();
    }

    // Not a second copy of an invoice the organization has (ADR 0047), as the analysis would not make one.
    @Test
    void refusesTheSameInvoiceAgain() throws IOException {
        fixtures.upload(
                accountant,
                "RE-2026-11-4711_Kaiser_Buerobedarf.pdf",
                new ClassPathResource("analysis/samples/RE-2026-11-4711_Kaiser_Buerobedarf.pdf")
                        .getContentAsByteArray());
        worker.work();

        // As the sample prints its sender's VAT id.
        var answer = enter("""
                {"documentId": "%s", "values": {
                  "identity.invoiceNumber": "re-2026-11-4711 ", "identity.invoiceDate": "16.11.2026",
                  "sender.name": "Kaiser Bürobedarf GmbH", "sender.vatId": "DE811111113"}}""".formatted(locked));

        assertThat(answer).hasStatus(HttpStatus.UNPROCESSABLE_CONTENT);
        assertThat(invoices(locked)).isZero();
    }

    // Blank as a change takes it: a no-break space is no invoice number.
    @Test
    void aNoBreakSpaceIsNoValue() {
        assertThat(enter("""
                        {"documentId": "%s", "values": {
                          "identity.invoiceNumber": "\u00a0", "identity.invoiceDate": "16.11.2026",
                          "sender.name": "Kaiser"}}""".formatted(locked))).hasStatus(HttpStatus.BAD_REQUEST);
    }

    // Only a document no run can judge is judged from an empty reading: one whose judged run is missing is a fault,
    // not a reason to drop every value the analysis read.
    @Test
    void anInvoiceTheAnalysisReadIsNeverJudgedFromAnEmptyReading() throws IOException {
        var read = fixtures.upload(
                accountant,
                "RE-2026-11-4711_Kaiser_Buerobedarf.pdf",
                new ClassPathResource("analysis/samples/RE-2026-11-4711_Kaiser_Buerobedarf.pdf")
                        .getContentAsByteArray());
        worker.work();
        var invoice = superuser
                .sql("select id from invoices where document_id = ?")
                .param(read)
                .query(UUID.class)
                .single();
        superuser.sql("""
                        delete from analysis_steps where step = 'assess'
                        and run_id in (select id from analysis_runs where document_id = ?)""").param(read).update();

        assertThat(mvc.patch()
                        .uri("/api/organizations/current/invoices/{id}/values", invoice)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"values\": {\"identity.invoiceNumber\": \"RE-1\"}}")
                        .with(accountant.accessToken()))
                .hasFailed();
        assertThat(superuser
                        .sql("select count(*) from invoice_fields where invoice_id = ?")
                        .param(invoice)
                        .query(Long.class)
                        .single())
                .isGreaterThan(5);
    }

    @Test
    void aDocumentInTheTrashGetsNone() {
        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/discard", locked)
                        .with(accountant.accessToken()))
                .hasStatusOk();

        assertThat(enter(KAISER.formatted(locked))).hasStatus(HttpStatus.CONFLICT);
    }

    @Test
    void onlyMembersWhoMayEditDocumentsEnterThoseOfTheirOwnOrganization() {
        var viewer = fixtures.member(organization, "VIEWER");
        assertThat(mvc.post()
                        .uri("/api/organizations/current/invoices")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(KAISER.formatted(locked))
                        .with(viewer.accessToken()))
                .hasStatus(HttpStatus.FORBIDDEN);
        var stranger = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        assertThat(mvc.post()
                        .uri("/api/organizations/current/invoices")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(KAISER.formatted(locked))
                        .with(stranger.accessToken()))
                .hasStatus(HttpStatus.NOT_FOUND);
        assertThat(invoices(locked)).isZero();
    }

    // Call B's values are entered with call A's, judged by the same checks (ADR 0050).
    @Test
    void entersTheAmountsWithTheInvoiceAndChecksThem() {
        var answer = enter("""
                {"documentId": "%s", "values": {
                  "identity.invoiceNumber": "RE-2026-11-4711", "identity.invoiceDate": "16.11.2026",
                  "sender.name": "Kaiser Bürobedarf GmbH", "sender.vatId": "DE811111113",
                  "amounts.rates[0].rate": "19 %%", "amounts.rates[0].net": "100,00 €", "amounts.rates[0].tax": "19,00 €",
                  "amounts.net": "100,00 €", "amounts.tax": "19,00 €", "amounts.gross": "120,00 €",
                  "payment.method": "TRANSFER"}}""".formatted(locked));

        assertThat(answer).hasStatus(HttpStatus.CREATED);
        var invoice = json.readTree(answer.getResponse().getContentAsByteArray());
        assertThat(value(invoice, "amounts.rates[0].net").get("value").asString())
                .isEqualTo("100.00");
        assertThat(value(invoice, "payment.method").get("value").asString()).isEqualTo("TRANSFER");
        assertThat(invoice.at("/taxCase/taxCase").asString()).isEqualTo("REGULAR");
        // Typed as wrongly as printed: 100 and 19 are not 120.
        assertThat(value(invoice, "amounts.gross").get("doubts").valueStream().map(JsonNode::asString))
                .containsExactly("NET_AND_TAX_ARE_NOT_GROSS");
        assertThat(invoice.get("status").asString()).isEqualTo("ACTION_NEEDED");
    }

    // Two rates given as the first and the third: the empty second is no rate, so the sums come from the two.
    @Test
    void sumsTheRatesGivenAroundAnEmptyOne() {
        var answer = enter("""
                {"documentId": "%s", "values": {
                  "identity.invoiceNumber": "RE-2026-11-4711", "identity.invoiceDate": "16.11.2026",
                  "sender.name": "Kaiser Bürobedarf GmbH",
                  "amounts.rates[0].rate": "19 %%", "amounts.rates[0].net": "100,00 €", "amounts.rates[0].tax": "19,00 €",
                  "amounts.rates[2].rate": "7 %%", "amounts.rates[2].net": "100,00 €", "amounts.rates[2].tax": "7,00 €",
                  "amounts.gross": "226,00 €"}}""".formatted(locked));

        assertThat(answer).hasStatus(HttpStatus.CREATED);
        var net = json.readTree(answer.getResponse().getContentAsByteArray())
                .get("computed")
                .valueStream()
                .filter(each -> each.get("field").asString().equals("amounts.net"))
                .findFirst()
                .orElseThrow();
        assertThat(net.get("value").asString()).isEqualTo("200.00");
        assertThat(net.get("rule").asString()).isEqualTo("SUM_OF_RATES");
    }

    // Without amounts, as before call B: nothing to check them by, so they ask for nothing.
    @Test
    void anInvoiceEnteredWithoutAmountsIsJudgedByItsOtherValues() {
        var invoice =
                json.readTree(enter(KAISER.formatted(locked)).getResponse().getContentAsByteArray());

        // The addresses the law requires are not entered (ADR 0062); no amount is asked for, as none was entered.
        assertThat(invoice.get("status").asString()).isEqualTo("ACTION_NEEDED");
        assertThat(invoice.get("missing").valueStream().map(JsonNode::asString))
                .contains("sender.street", "recipient.name")
                .noneMatch(field -> field.startsWith("amounts.") || field.startsWith("supply."));
        // Nor a tax case: nothing on the invoice as entered tells.
        assertThat(invoice.get("taxCase").isNull()).isTrue();
        assertThat(invoice.get("values")
                        .valueStream()
                        .map(each -> each.get("field").asString()))
                .noneMatch(field -> field.startsWith("amounts.") || field.startsWith("payment."));
    }

    private MvcTestResult enter(String body) {
        return mvc.post()
                .uri("/api/organizations/current/invoices")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .with(accountant.accessToken())
                .exchange();
    }

    private long invoices(UUID document) {
        return superuser
                .sql("select count(*) from invoices where document_id = ?")
                .param(document)
                .query(Long.class)
                .single();
    }

    private JsonNode result(UUID document) {
        var answer = mvc.get()
                .uri("/api/organizations/current/documents/analysis?documentId={id}", document)
                .with(accountant.accessToken())
                .exchange();
        assertThat(answer).hasStatusOk();
        return json.readTree(answer.getResponse().getContentAsByteArray()).get(0);
    }

    private static JsonNode value(JsonNode invoice, String field) {
        return invoice.get("values")
                .valueStream()
                .filter(each -> each.get("field").asString().equals(field))
                .findFirst()
                .orElseThrow();
    }
}
