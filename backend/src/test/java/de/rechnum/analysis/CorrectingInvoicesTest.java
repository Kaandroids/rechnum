package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.AuditTrail;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import de.rechnum.invoice.InvoiceRateLimitsAccess;
import de.rechnum.ratelimit.RateLimiter;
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

    @Autowired
    private RateLimiter rateLimiter;

    @Autowired
    private de.rechnum.invoice.Invoices invoices;

    @Autowired
    private de.rechnum.tenancy.RowLevelSecurity rowLevelSecurity;

    @Autowired
    private org.springframework.transaction.support.TransactionTemplate transaction;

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
        // The accounts' doubts aside, as a person clears them: this is about the reading (ADR 0053).
        fixtures.accountsRight(document);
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
        // A VAT id with a wrong check digit stays doubtful whoever typed it, as information (ADR 0062).
        assertThat(value(detail, "sender.vatId").get("doubts").get(0).asString())
                .isEqualTo("VAT_ID_CHECK_DIGIT");
        assertThat(value(detail, "sender.vatId").get("stops").isEmpty()).isTrue();
        assertThat(detail.get("status").asString()).isEqualTo("ANALYSED");
        // A date that cannot be read stops.
        var unreadable = body(change("""
                {"values": {"identity.deliveryDate": "Anfang November"}}"""));
        assertThat(value(unreadable, "identity.deliveryDate").get("stops").toString())
                .isEqualTo("[\"NOT_A_DATE\"]");
        assertThat(unreadable.get("status").asString()).isEqualTo("ACTION_NEEDED");

        var fixed = body(change("""
                {"values": {"sender.vatId": "DE811111113", "identity.deliveryDate": "1.11.2026"},
                 "reason": "OWN_ENTRY_CORRECTED"}"""));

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

    // A no-break space is as blank to the analysis as a space: the value is not on the document.
    @Test
    void onlySpacesOfAnyKindSayAValueIsNotOnTheDocument() {
        var detail = body(change("""
                {"values": {"recipient.name": "\\u00a0\\u202f"}}"""));

        assertThat(detail.get("values")
                        .valueStream()
                        .map(each -> each.get("field").asString()))
                .doesNotContain("recipient.name");
        assertThat(superuser
                        .sql("select coalesce(after_text, '-') from invoice_value_changes where invoice_id = ?")
                        .param(invoice)
                        .query(String.class)
                        .single())
                .isEqualTo("-");
    }

    // A later call A may no longer read a field: its old correction is left out, and stops nothing.
    @Test
    void aCorrectionOfAFieldTheReadingNoLongerHasStopsNothing() {
        superuser.sql("""
                        insert into invoice_value_changes (tenant_id, invoice_id, field, after_text, changed_by)
                        values (?, ?, 'sender.formerField', 'alt', ?)""").params(organization, invoice, accountant.userId()).update();

        assertThat(change("""
                        {"values": {"sender.name": "Kaiser Büro AG"}}""")).hasStatusOk();
        superuser
                .sql("update analysis_runs set status = 'FAILED' where document_id = ? and pipeline = 'DOCUMENT'")
                .param(document)
                .update();
        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/analysis/retry", document)
                        .with(accountant.accessToken()))
                .hasStatus(HttpStatus.NO_CONTENT);
        worker.work();

        assertThat(superuser
                        .sql(
                                "select status from analysis_runs where document_id = ? and pipeline = 'DOCUMENT' order by created_at desc limit 1")
                        .param(document)
                        .query(String.class)
                        .single())
                .isEqualTo("DONE");
    }

    // Judged again from the run that recorded the invoice, not from one still going that may read otherwise.
    @Test
    void aChangeIsJudgedFromTheLastRunThatIsDone() {
        var done = superuser
                .sql("select id from analysis_runs where document_id = ? and pipeline = 'DOCUMENT' and status = 'DONE'")
                .param(document)
                .query(UUID.class)
                .single();
        var going = superuser
                .sql("""
                        insert into analysis_runs (tenant_id, document_id, status, created_at)
                        values (?, ?, 'RUNNING', now() + interval '1 minute') returning id""")
                .params(organization, document)
                .query(UUID.class)
                .single();
        superuser.sql("""
                        insert into analysis_steps (tenant_id, run_id, step, step_version, status, attempt, started_at,
                                                    finished_at, output)
                        select tenant_id, ?, step, step_version, status, attempt, started_at, finished_at,
                               case when step = 'read'
                                    then jsonb_set(output, '{identity,invoiceNumber,text}', '"FROM-THE-RUN-GOING"')
                                    else output end
                        from analysis_steps where run_id = ?""").params(going, done).update();

        var detail = body(change("""
                {"values": {"sender.name": "Kaiser Büro AG"}}"""));

        assertThat(value(detail, "identity.invoiceNumber").get("printed").asString())
                .isEqualTo("RE-2026-11-4711");
    }

    // A run that ends while a person saves a change waits for the change, or the change for the run: never a half.
    @Test
    void theEndOfARunHoldsTheInvoiceBeforeItReadsTheCorrections() throws Exception {
        var held = new java.util.concurrent.CountDownLatch(1);
        var release = new java.util.concurrent.CountDownLatch(1);
        var holder = new Thread(() ->
                transaction.executeWithoutResult(status -> rowLevelSecurity.inTenant(organization, () -> {
                    invoices.corrections(organization, document);
                    held.countDown();
                    try {
                        release.await();
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                    return null;
                })));
        holder.start();
        held.await();
        var saving = java.util.concurrent.CompletableFuture.supplyAsync(() -> change("""
                {"values": {"sender.name": "Kaiser Büro AG"}}"""));

        Thread.sleep(500);
        assertThat(saving).isNotDone();
        release.countDown();
        holder.join();
        assertThat(saving.get()).hasStatusOk();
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
                .sql("update analysis_runs set status = 'FAILED' where document_id = ? and pipeline = 'DOCUMENT'")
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

    // Only a rate given now is judged (#526): one a person saved before as free text, when the field was one, does not
    // stop a later change of another value.
    @Test
    void aRateSavedBeforeAsFreeTextDoesNotStopALaterChange() {
        assertThat(change("""
                        {"values": {"amounts.rates[0].rate": "7 %"}}""")).hasStatusOk();
        assertThat(superuser
                        .sql(
                                "update invoice_value_changes set after_text = '7 % USt' where invoice_id = ? and field = ?")
                        .params(invoice, "amounts.rates[0].rate")
                        .update())
                .isOne();

        assertThat(change("""
                        {"values": {"sender.name": "Kaiser Büro AG"}}""")).hasStatusOk();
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
        // Also a wrong name given with no change: said, not passed over.
        assertThat(change("""
                        {"values": {"identity.amount": null}}""")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(change("""
                        {"values": {"document.kind": null}}""")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(change("""
                        {"values": {"sender.name\\u0000": "X"}}""")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(change("""
                        {"values": {}}""")).hasStatus(HttpStatus.BAD_REQUEST);
        // A VAT rate that is no rate (#526).
        assertThat(change("""
                        {"values": {"amounts.rates[0].rate": "neunzehn"}}""")).hasStatus(HttpStatus.BAD_REQUEST);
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

    // Each correction judges the invoice again and adds to records that are never thinned out.
    @Test
    void changesAreLimitedPerPerson() {
        rateLimiter.consume(
                InvoiceRateLimitsAccess.CHANGES_PER_MEMBER,
                accountant.userId() + ":" + organization,
                InvoiceRateLimitsAccess.CHANGES_PER_MEMBER.requests());

        assertThat(change("""
                        {"values": {"sender.name": "X"}}""")).hasStatus(HttpStatus.TOO_MANY_REQUESTS);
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
