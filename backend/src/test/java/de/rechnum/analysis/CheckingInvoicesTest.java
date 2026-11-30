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
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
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
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * A person checks an invoice (ADR 0046): it is read-only then, and its document stays out of the trash, until the check
 * is taken back. Through the API, on an invoice a real run of the worker made from a sample document.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class CheckingInvoicesTest {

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
    private RowLevelSecurity rowLevelSecurity;

    @Autowired
    private TransactionTemplate transaction;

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
        // The accounts' doubts aside, as a person clears them: this is about the check (ADR 0053).
        fixtures.accountsRight(document);
        invoice = superuser
                .sql("select id from invoices where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
    }

    @Test
    void aCheckedInvoiceSaysWhoCheckedItAndNeedsNoActionAnyMore() {
        superuser
                .sql("update invoices set status = 'ACTION_NEEDED' where id = ?")
                .param(invoice)
                .update();
        assertThat(counts().get("actionNeeded").asLong()).isEqualTo(1);

        var detail = body(check());

        assertThat(detail.at("/checked/by/email").asString()).isEqualTo(accountant.email());
        assertThat(detail.at("/checked/at").isString()).isTrue();
        // Its status stays the analysis's judgement; only the view of those needing action leaves it out.
        assertThat(detail.get("status").asString()).isEqualTo("ACTION_NEEDED");
        assertThat(counts().get("actionNeeded").asLong()).isZero();
        assertThat(counts().get("all").asLong()).isEqualTo(1);
        assertThat(listed().get("checked").asBoolean()).isTrue();

        var entry = entry("invoice.checked");
        assertThat(entry.at("/actor").asString()).isEqualTo(accountant.userId().toString());
        assertThat(entry.at("/target_id").asString()).isEqualTo(invoice.toString());
        assertThat(entry.at("/old_value/checked").asBoolean()).isFalse();
        assertThat(entry.at("/new_value/checked").asBoolean()).isTrue();
    }

    @Test
    void aCheckedInvoiceCannotBeChangedUntilTheCheckIsTakenBack() {
        check();

        assertThat(change()).hasStatus(HttpStatus.CONFLICT);
        assertThat(superuser
                        .sql("select count(*) from invoice_value_changes where invoice_id = ?")
                        .param(invoice)
                        .query(Long.class)
                        .single())
                .isZero();

        var detail = body(withdraw());
        assertThat(detail.get("checked").isNull()).isTrue();
        assertThat(listed().get("checked").asBoolean()).isFalse();
        assertThat(change()).hasStatusOk();
        assertThat(AuditTrail.actions(superuser, organization))
                .endsWith("invoice.checked", "invoice.check_withdrawn", "invoice.values_changed");
        var entry = entry("invoice.check_withdrawn");
        assertThat(entry.at("/old_value/checked").asBoolean()).isTrue();
        assertThat(entry.at("/new_value/checked").asBoolean()).isFalse();
    }

    // A second click, or a second person at the same moment: nothing is recorded twice.
    @Test
    void checksOnlyWhatIsNotCheckedAndTakesBackOnlyWhatIs() {
        assertThat(withdraw()).hasStatus(HttpStatus.CONFLICT);
        assertThat(check()).hasStatusOk();
        assertThat(check()).hasStatus(HttpStatus.CONFLICT);

        assertThat(AuditTrail.actions(superuser, organization).stream()
                        .filter(action -> action.startsWith("invoice.check")))
                .containsExactly("invoice.checked");
    }

    @Test
    void theDocumentOfACheckedInvoiceStaysOutOfTheTrash() {
        check();

        assertThat(discard()).hasStatus(HttpStatus.CONFLICT);
        assertThat(superuser
                        .sql("select discarded_at is null from documents where id = ?")
                        .param(document)
                        .query(Boolean.class)
                        .single())
                .isTrue();
        assertThat(AuditTrail.actions(superuser, organization)).doesNotContain("document.discarded");
        assertThat(documentListed().get("invoiceChecked").asBoolean()).isTrue();

        withdraw();
        assertThat(documentListed().get("invoiceChecked").asBoolean()).isFalse();
        assertThat(discard()).hasStatusOk();
    }

    // Unreachable through the screens, as checking needs the document out of the trash; the backend refuses anyway.
    @Test
    void theDocumentOfACheckedInvoiceIsNotDeleted() {
        var owner = fixtures.member(organization, "OWNER");
        assertThat(discard()).hasStatusOk();
        superuser
                .sql("update invoices set checked_at = now(), checked_by = ? where id = ?")
                .params(owner.userId(), invoice)
                .update();

        assertThat(mvc.delete()
                        .uri("/api/organizations/current/documents/{id}", document)
                        .with(owner.accessToken()))
                .hasStatus(HttpStatus.CONFLICT);
        assertThat(superuser
                        .sql("select count(*) from documents where id = ?")
                        .param(document)
                        .query(Long.class)
                        .single())
                .isOne();
    }

    // A check made while a discard waits for the document is seen by the discard: it reads after it wrote.
    @Test
    void aDiscardWaitingForTheDocumentSeesACheckMadeMeanwhile() throws Exception {
        var held = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var holder = new Thread(() ->
                transaction.executeWithoutResult(status -> rowLevelSecurity.inTenant(organization, () -> {
                    // As a check holds it; outside a request, through the analysis's way to the same lock.
                    documents.holdForAnalysis(organization, document);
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
        var discarding = CompletableFuture.supplyAsync(this::discard);
        Thread.sleep(500);
        assertThat(discarding).isNotDone();

        superuser
                .sql("update invoices set checked_at = now(), checked_by = ? where id = ?")
                .params(accountant.userId(), invoice)
                .update();
        release.countDown();
        holder.join();

        assertThat(discarding.get()).hasStatus(HttpStatus.CONFLICT);
    }

    // No run reaches a checked invoice today; should one, it fails rather than write over what a person checked.
    @Test
    void aRunThatReachesACheckedInvoiceFailsInsteadOfChangingIt() {
        check();
        var hash = superuser
                .sql("select values_hash from invoices where id = ?")
                .param(invoice)
                .query(String.class)
                .single();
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
                        .sql("select values_hash from invoices where id = ? and checked_at is not null")
                        .param(invoice)
                        .query(String.class)
                        .single())
                .isEqualTo(hash);
        assertThat(AuditTrail.actions(superuser, organization)).doesNotContain("invoice.analysed_again");
    }

    @Test
    void anInvoiceWhoseDocumentIsInTheTrashCannotBeChecked() {
        assertThat(discard()).hasStatusOk();

        assertThat(check()).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(superuser
                        .sql("select checked_at is null from invoices where id = ?")
                        .param(invoice)
                        .query(Boolean.class)
                        .single())
                .isTrue();
    }

    @Test
    void onlyMembersWhoMayEditDocumentsCheckInvoicesOfTheirOwnOrganization() {
        var viewer = fixtures.member(organization, "VIEWER");
        assertThat(mvc.post()
                        .uri("/api/organizations/current/invoices/{id}/check", invoice)
                        .with(viewer.accessToken()))
                .hasStatus(HttpStatus.FORBIDDEN);
        var stranger = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        assertThat(mvc.post()
                        .uri("/api/organizations/current/invoices/{id}/check", invoice)
                        .with(stranger.accessToken()))
                .hasStatus(HttpStatus.NOT_FOUND);

        check();
        assertThat(mvc.delete()
                        .uri("/api/organizations/current/invoices/{id}/check", invoice)
                        .with(viewer.accessToken()))
                .hasStatus(HttpStatus.FORBIDDEN);
        assertThat(mvc.delete()
                        .uri("/api/organizations/current/invoices/{id}/check", invoice)
                        .with(stranger.accessToken()))
                .hasStatus(HttpStatus.NOT_FOUND);
        assertThat(listed().get("checked").asBoolean()).isTrue();
    }

    // Nothing may stop a checked invoice (#531): a stopping doubt a correction brings after the accounts were chosen,
    // neither corrected nor continued past, holds the check although every account is right; continued past, it
    // holds nothing.
    @Test
    void aStoppingDoubtThatAroseAfterTheAccountsHoldsTheCheckUntilContinuedPast() {
        assertThat(mvc.patch()
                        .uri("/api/organizations/current/invoices/{id}/values", invoice)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"values\": {\"amounts.gross\": \"999,99\"}}")
                        .with(accountant.accessToken()))
                .hasStatusOk();

        var refused = check();
        assertThat(refused).hasStatus(HttpStatus.UNPROCESSABLE_CONTENT);
        assertThat(refused).bodyJson().extractingPath("$.type").isEqualTo("urn:rechnum:problem:open-doubts");
        assertThat(listed().get("checked").asBoolean()).isFalse();

        assertThat(mvc.post()
                        .uri("/api/organizations/current/invoices/{id}/continue", invoice)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"note\": \"Rechenfehler des Absenders\"}")
                        .with(accountant.accessToken()))
                .hasStatusOk();
        // The continuation starts the assignment anew: once it chose the accounts, as a person would see them right.
        worker.work();
        fixtures.accountsRight(document);
        assertThat(check()).hasStatusOk();
    }

    private MvcTestResult check() {
        return mvc.post()
                .uri("/api/organizations/current/invoices/{id}/check", invoice)
                .with(accountant.accessToken())
                .exchange();
    }

    private MvcTestResult withdraw() {
        return mvc.delete()
                .uri("/api/organizations/current/invoices/{id}/check", invoice)
                .with(accountant.accessToken())
                .exchange();
    }

    private MvcTestResult change() {
        return mvc.patch()
                .uri("/api/organizations/current/invoices/{id}/values", invoice)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"values\": {\"sender.name\": \"Kaiser Büro AG\"}}")
                .with(accountant.accessToken())
                .exchange();
    }

    private MvcTestResult discard() {
        return mvc.post()
                .uri("/api/organizations/current/documents/{id}/discard", document)
                .with(accountant.accessToken())
                .exchange();
    }

    private JsonNode counts() {
        return body(mvc.get()
                .uri("/api/organizations/current/invoices/counts")
                .with(accountant.accessToken())
                .exchange());
    }

    private JsonNode listed() {
        return body(mvc.get()
                        .uri("/api/organizations/current/invoices")
                        .with(accountant.accessToken())
                        .exchange())
                .get("invoices")
                .get(0);
    }

    private JsonNode documentListed() {
        return body(mvc.get()
                .uri("/api/organizations/current/documents/{id}", document)
                .with(accountant.accessToken())
                .exchange());
    }

    private JsonNode body(MvcTestResult answer) {
        assertThat(answer).hasStatusOk();
        return json.readTree(answer.getResponse().getContentAsByteArray());
    }

    /** The organization's last entry of the action. */
    private JsonNode entry(String action) {
        return json.readTree(superuser
                .sql("""
                        select jsonb_build_object('actor', actor_user_id, 'target_id', target_id,
                                                  'old_value', old_value, 'new_value', new_value)::text
                        from audit_log where tenant_id = ? and action = ? order by seq desc limit 1""")
                .params(organization, action)
                .query(String.class)
                .single());
    }
}
