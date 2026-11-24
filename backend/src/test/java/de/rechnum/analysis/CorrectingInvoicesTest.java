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
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * A person corrects what the analysis read (ADR 0045): through the API, on an invoice a real run of the worker made
 * from a sample document with the recorded model.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class CorrectingInvoicesTest {

    private static final String INVOICE = "RE-2026-11-4711_Kaiser_Buerobedarf.pdf";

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
    private UUID document;
    private UUID invoice;

    @BeforeEach
    void analysedInvoice() throws IOException {
        fixtures = new DocumentFixtures(mvc, superuser);
        // Runs other tests left waiting are not this test's to work.
        superuser.sql("delete from analysis_queue").update();
        organization = fixtures.organization();
        accountant = fixtures.member(organization, "ACCOUNTANT");
        document = fixtures.upload(
                accountant, INVOICE, new ClassPathResource("analysis/samples/" + INVOICE).getContentAsByteArray());
        worker.work();
        invoice = superuser
                .sql("select id from invoices where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
    }

    @Test
    void aCorrectedValueCountsAsCertainAndSaysWhoChangedItAndWhy() {
        var answer = change("""
                {"values": {"identity.invoiceNumber": "RE-2026-11-4712"}, "reason": "WRONGLY_READ"}""");

        assertThat(answer).hasStatusOk();
        var detail = body(answer);
        var number = value(detail, "identity.invoiceNumber");
        assertThat(number.get("printed").asString()).isEqualTo("RE-2026-11-4712");
        assertThat(number.get("confidence").asInt()).isEqualTo(100);
        assertThat(number.get("doubts").isEmpty()).isTrue();
        // Typed by a person: not looked for on the document.
        assertThat(number.get("place").isNull()).isTrue();
        var change = detail.get("changes").get(0);
        assertThat(change.get("field").asString()).isEqualTo("identity.invoiceNumber");
        assertThat(change.get("reason").asString()).isEqualTo("WRONGLY_READ");
        assertThat(change.get("reasonText").isNull()).isTrue();
        // A current member without a name shows by email, as the documents show people.
        assertThat(change.at("/changedBy/email").asString()).isEqualTo(accountant.email());
        // The others stay as the model read them.
        assertThat(value(detail, "identity.invoiceDate").get("place").isNull()).isFalse();
    }

    @Test
    void aCorrectionIsCheckedByTheRulesOfAReading() {
        var detail = body(change("""
                {"values": {"identity.deliveryDate": "1.11.2026", "sender.vatId": "DE811111112"}}"""));

        // Read as a date, and the service follows the delivery date (§ 14 Abs. 4 Nr. 6 UStG).
        assertThat(value(detail, "identity.deliveryDate").get("value").asString())
                .isEqualTo("2026-11-01");
        assertThat(detail.at("/service/rule").asString()).isEqualTo("DELIVERY_DATE");
        assertThat(detail.at("/service/date").asString()).isEqualTo("2026-11-01");
        // A VAT id with a wrong check digit stays doubtful whoever typed it, and the invoice needs action.
        assertThat(value(detail, "sender.vatId").get("doubts").get(0).asString())
                .isEqualTo("VAT_ID_CHECK_DIGIT");
        assertThat(detail.get("status").asString()).isEqualTo("ACTION_NEEDED");

        var fixed = body(change("""
                {"values": {"sender.vatId": "DE811111113"}, "reason": "OWN_ENTRY_CORRECTED"}"""));

        assertThat(value(fixed, "sender.vatId").get("doubts").isEmpty()).isTrue();
        assertThat(fixed.get("status").asString()).isEqualTo("ANALYSED");
        // Each field's latest change: the earlier one of the date still stands.
        assertThat(fixed.get("changes")
                        .valueStream()
                        .map(each -> each.get("field").asString()))
                .containsExactly("identity.deliveryDate", "sender.vatId");
    }

    @Test
    void aPersonCanSayAValueIsNotOnTheDocument() {
        var detail = body(change("""
                {"values": {"recipient.name": "  "}, "reason": "OTHER", "reasonText": "Steht so nicht drauf"}"""));

        assertThat(detail.get("values")
                        .valueStream()
                        .map(each -> each.get("field").asString()))
                .doesNotContain("recipient.name");
        var change = detail.get("changes").get(0);
        assertThat(change.get("field").asString()).isEqualTo("recipient.name");
        assertThat(change.get("reason").asString()).isEqualTo("OTHER");
        assertThat(change.get("reasonText").asString()).isEqualTo("Steht so nicht drauf");
    }

    // ADR 0042: the log names who changed what and why, and holds no value and no words of the person.
    @Test
    void theChangeIsInTheAuditLogWithoutItsContent() {
        change("""
                {"values": {"identity.invoiceNumber": "RE-2026-11-4712", "sender.name": "Kaiser Büro AG"},
                 "reason": "OTHER", "reasonText": "Mit Frau Müller geklärt"}""");

        assertThat(AuditTrail.actions(superuser, organization)).endsWith("invoice.values_changed");
        var entry = entry("invoice.values_changed");
        assertThat(entry.at("/actor").asString()).isEqualTo(accountant.userId().toString());
        assertThat(entry.at("/target_id").asString()).isEqualTo(invoice.toString());
        assertThat(entry.at("/new_value/changed").valueStream().map(JsonNode::asString))
                .containsExactly("identity.invoiceNumber", "sender.name");
        assertThat(entry.at("/new_value/reason").asString()).isEqualTo("OTHER");
        assertThat(entry.at("/new_value/reasonTextHash").asString()).matches("[0-9a-f]{64}");
        assertThat(entry.at("/new_value/valuesHash").asString())
                .isNotEqualTo(entry.at("/old_value/valuesHash").asString());
        assertThat(entry.toString()).doesNotContain("RE-2026-11-4712", "Kaiser Büro", "Müller");
    }

    @Test
    void aValueGivenAsItStandsChangesNothing() {
        var before = AuditTrail.actions(superuser, organization);

        assertThat(change("""
                        {"values": {"identity.invoiceNumber": "RE-2026-11-4711"}}""")).hasStatusOk();

        assertThat(AuditTrail.actions(superuser, organization)).isEqualTo(before);
        assertThat(superuser
                        .sql("select count(*) from invoice_value_changes where invoice_id = ?")
                        .param(invoice)
                        .query(Long.class)
                        .single())
                .isZero();
    }

    // A person's change wins: a later run of the document keeps it (ADR 0045).
    @Test
    void aNewAnalysisKeepsTheCorrection() {
        change("""
                {"values": {"identity.invoiceNumber": "RE-2026-11-4712"}}""");
        superuser
                .sql("update analysis_runs set status = 'FAILED' where document_id = ?")
                .param(document)
                .update();

        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/analysis/retry", document)
                        .with(accountant.accessToken()))
                .hasStatus(HttpStatus.NO_CONTENT);
        worker.work();

        assertThat(superuser.sql("""
                                select printed || ' ' || confidence from invoice_fields
                                where invoice_id = ? and field = 'identity.invoiceNumber'""").param(invoice).query(String.class).single())
                .isEqualTo("RE-2026-11-4712 100");
        assertThat(AuditTrail.actions(superuser, organization)).endsWith("invoice.analysed_again", "document.analysed");
    }

    @Test
    void refusesWhatAPersonCannotChange() {
        // Not a value call A reads, and what the gate decided by.
        assertThat(change("""
                        {"values": {"identity.amount": "12,00"}}""")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(change("""
                        {"values": {"document.kind": "MAHNUNG"}}""")).hasStatus(HttpStatus.BAD_REQUEST);
        // The person's words come with the reason that asks for them, and only with it.
        assertThat(change("""
                        {"values": {"sender.name": "X"}, "reason": "OTHER"}""")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(change("""
                        {"values": {"sender.name": "X"}, "reason": "WRONGLY_READ", "reasonText": "weil"}""")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(change("""
                        {"values": {}}""")).hasStatus(HttpStatus.BAD_REQUEST);
        // None of them left anything behind.
        assertThat(superuser
                        .sql("select count(*) from invoice_value_changes where invoice_id = ?")
                        .param(invoice)
                        .query(Long.class)
                        .single())
                .isZero();
    }

    @Test
    void onlyMembersWhoMayEditDocumentsChangeValuesOfTheirOwnOrganization() {
        var viewer = fixtures.member(organization, "VIEWER");
        assertThat(mvc.patch()
                        .uri("/api/organizations/current/invoices/{id}/values", invoice)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"values\": {\"sender.name\": \"X\"}}")
                        .with(viewer.accessToken()))
                .hasStatus(HttpStatus.FORBIDDEN);

        var stranger = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        assertThat(mvc.patch()
                        .uri("/api/organizations/current/invoices/{id}/values", invoice)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"values\": {\"sender.name\": \"X\"}}")
                        .with(stranger.accessToken()))
                .hasStatus(HttpStatus.NOT_FOUND);
    }

    @Test
    void anInvoiceInTheTrashCannotBeChanged() {
        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/discard", document)
                        .with(accountant.accessToken()))
                .hasStatusOk();

        assertThat(change("""
                        {"values": {"sender.name": "X"}}""")).hasStatus(HttpStatus.NOT_FOUND);
        // Refused before anything is written, not only not shown.
        assertThat(superuser
                        .sql("select count(*) from invoice_value_changes where invoice_id = ?")
                        .param(invoice)
                        .query(Long.class)
                        .single())
                .isZero();
    }

    // GDPR Art. 17: the content of a change goes with the document (ADR 0042).
    @Test
    void theChangesGoWithTheDocumentWhenThatIsDeletedForGood() {
        change("""
                {"values": {"sender.name": "Kaiser Büro AG"}}""");
        var owner = fixtures.member(organization, "OWNER");
        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/discard", document)
                        .with(owner.accessToken()))
                .hasStatusOk();

        assertThat(mvc.delete()
                        .uri("/api/organizations/current/documents/{id}", document)
                        .with(owner.accessToken()))
                .hasStatus(HttpStatus.NO_CONTENT);

        assertThat(superuser
                        .sql("select count(*) from invoice_value_changes where invoice_id = ?")
                        .param(invoice)
                        .query(Long.class)
                        .single())
                .isZero();
    }

    private MvcTestResult change(String body) {
        return mvc.patch()
                .uri("/api/organizations/current/invoices/{id}/values", invoice)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .with(accountant.accessToken())
                .exchange();
    }

    private JsonNode body(MvcTestResult answer) {
        assertThat(answer).hasStatusOk();
        return json.readTree(answer.getResponse().getContentAsByteArray());
    }

    private static JsonNode value(JsonNode detail, String field) {
        return detail.get("values")
                .valueStream()
                .filter(each -> each.get("field").asString().equals(field))
                .findFirst()
                .orElseThrow();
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
