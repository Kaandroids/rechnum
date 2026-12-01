package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.AuditTrail;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import de.rechnum.invoice.PositionAccounts;
import de.rechnum.ratelimit.RateLimiter;
import de.rechnum.tenancy.RowLevelSecurity;
import java.io.IOException;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The second pipeline's runs (ADR 0053, 0056): when an invoice's account assignment starts, starts again or waits, as
 * its window reads it, and that the reading of the document is not mistaken for it.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class AccountAssignmentRunsTest {

    private static final String INVOICE = "Kaiser_RE-2026-11-4820_Skonto.pdf";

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
    private PositionAccounts positionAccounts;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private RowLevelSecurity rowLevelSecurity;

    @Autowired
    private JdbcClient jdbc;

    private DocumentFixtures fixtures;
    private Member owner;
    private Member accountant;

    @BeforeEach
    void organization() {
        fixtures = new DocumentFixtures(mvc, superuser);
        // Runs other tests left waiting are not this test's to work.
        superuser.sql("delete from analysis_queue").update();
        var organization = fixtures.organization();
        owner = fixtures.member(organization, "OWNER");
        accountant = fixtures.member(organization, "ACCOUNTANT");
    }

    // Every organization books with a chart (ADR 0058): rechnum's SKR 03 until it chooses another.
    @Test
    void anOrganizationThatChoseNoChartAssignsWithSkr03() throws IOException {
        var document = analysed();

        assertThat(runs(document)).containsExactly("DONE");
        assertThat(taken(document).at("/chart/chart").asString()).isEqualTo("SKR03");
    }

    // The worker that ends the reading takes the assignment it queued next: the run is done when the work is.
    @Test
    void aRecordedInvoiceIsTakenAsItStands() throws IOException {

        var document = analysed();

        assertThat(runs(document)).containsExactly("DONE");
        var taken = taken(document);
        assertThat(taken.get("invoice").asString())
                .isEqualTo(invoiceId(document).toString());
        assertThat(taken.get("direction").asString()).isEqualTo("INCOMING");
        assertThat(taken.get("counterparty").asString())
                .isEqualTo(value(detail(document), "sender.name").get("value").asString());
        assertThat(taken.at("/chart/chart").asString()).isEqualTo("SKR03");
        // The tax case and where its sender is, which the booking key follows.
        assertThat(taken.get("taxCase").asString()).isEqualTo("REGULAR");
        assertThat(taken.get("senderPlace").asString()).isEqualTo("SENDER_IN_GERMANY");
        // Its only rate, which a position that prints none is taxed at.
        assertThat(taken.get("onlyRate").asString())
                .isEqualTo(value(detail(document), "amounts.rates[0].rate")
                        .get("value")
                        .asString());
        var first = taken.at("/positions/0");
        assertThat(first.get("place").asInt()).isZero();
        assertThat(first.at("/parts/description").asString())
                .isEqualTo(value(detail(document), "positions[0].description")
                        .get("value")
                        .asString());
        assertThat(detail(document).get("accountAssignment").asString()).isEqualTo("DONE");
        // The document's own result is its reading's, though the assignment ran after it.
        assertThat(analysis(document).get("state").asString()).isEqualTo("INVOICE");
    }

    // The recorded descriptions are found by what the real pipeline takes of each sample, not only by what the tool
    // that
    // records them builds: none of the samples' assignments fails with the recorded model.
    @Test
    void everySamplesAssignmentRunsWithTheRecordedModel() throws IOException {
        var samples = new org.springframework.core.io.support.PathMatchingResourcePatternResolver()
                .getResources("classpath:analysis/samples/*.pdf");

        for (var sample : samples) {
            fixtures.upload(accountant, sample.getFilename(), sample.getContentAsByteArray());
            worker.work();
        }

        var statuses = superuser
                .sql("""
                        select status from analysis_runs
                        where tenant_id = ? and pipeline = 'ACCOUNTS'""")
                .param(accountant.organizationId())
                .query(String.class)
                .list();
        assertThat(samples).hasSizeGreaterThan(5);
        assertThat(statuses).hasSizeGreaterThan(3).containsOnly("DONE");
    }

    // Each position is described for the account search, in one call recorded like every call of the model.
    @Test
    void eachPositionIsDescribedForTheAccountSearch() throws IOException {

        var document = analysed();

        var described = output(document, "describe").get("positions");
        assertThat(described.valueStream().map(position -> position.get("place").asInt()))
                .containsExactlyInAnyOrderElementsOf(taken(document)
                        .get("positions")
                        .valueStream()
                        .map(position -> position.get("place").asInt())
                        .toList());
        assertThat(described.valueStream()).isNotEmpty().allSatisfy(position -> {
            assertThat(position.get("description").asString()).isNotBlank();
            assertThat(position.get("category").asString()).isIn("EXPENSE", "FIXED_ASSET", "OTHER_BALANCE");
        });
        assertThat(superuser.sql("""
                                select c.prompt from analysis_model_calls c join analysis_runs r on r.id = c.run_id
                                where r.document_id = ? and r.pipeline = 'ACCOUNTS'
                                order by c.created_at, c.id""").param(document).query(String.class).list())
                .containsExactly("describe", "choose");
        // Each described position gets the model's choice, with its confidence and reason.
        var chosen = output(document, "choose").get("positions");
        assertThat(chosen.valueStream().map(position -> position.get("place").asInt()))
                .containsExactlyInAnyOrderElementsOf(described
                        .valueStream()
                        .map(position -> position.get("place").asInt())
                        .toList());
        assertThat(chosen.valueStream()).allSatisfy(position -> {
            assertThat(position.get("confidence").asInt()).isBetween(0, 100);
            assertThat(position.get("reason").asString()).isNotBlank();
        });
    }

    // The run's end gives each position the account chosen for it, with its confidence, reason and doubts, and an
    // audit entry with the accounts but not the reasons, which may repeat what a position says.
    @Test
    void eachPositionTakesTheAccountChosenForIt() throws IOException {
        var document = analysed();

        var chosen = output(document, "choose").get("positions");
        var keys = output(document, "key").get("positions");
        var accounts = detail(document).get("accounts");
        assertThat(accounts.valueStream().map(account -> account.get("place").asInt()))
                .containsExactlyElementsOf(chosen.valueStream()
                        .map(one -> one.get("place").asInt())
                        .sorted()
                        .toList());
        for (var one : chosen) {
            var account = accounts.valueStream()
                    .filter(each ->
                            each.get("place").asInt() == one.get("place").asInt())
                    .findFirst()
                    .orElseThrow();
            assertThat(account.get("account")).isEqualTo(one.get("account"));
            assertThat(account.get("confidence").asInt())
                    .isEqualTo(one.get("confidence").asInt());
            assertThat(account.get("reason").asString())
                    .isEqualTo(one.get("reason").asString());
            assertThat(account.get("doubts").isArray()).isTrue();
            // And the booking key the rule set for it.
            var keyed = keys.valueStream()
                    .filter(each ->
                            each.get("place").asInt() == one.get("place").asInt())
                    .findFirst()
                    .orElseThrow();
            assertThat(account.get("bookingKey")).isEqualTo(keyed.get("key"));
        }
        // A regular invoice of 19 % on accounts not automatic: input tax 19 %.
        assertThat(accounts.valueStream()
                        .map(account -> account.get("bookingKey").asString("none")))
                .contains("401");
        var entry = superuser
                .sql("""
                        select new_value::text from audit_log
                        where tenant_id = ? and action = 'invoice.accounts_assigned' and target_id = ?""")
                .params(accountant.organizationId(), invoiceId(document))
                .query(String.class)
                .single();
        assertThat(entry)
                .contains("\"account\"")
                .doesNotContain(chosen.get(0).get("reason").asString());
    }

    // An account is a position's for what it said when it was chosen: one a person changed since shows none, until a
    // new run chooses again.
    @Test
    void aChangedPositionNoLongerShowsTheAccountChosenForIt() throws IOException {
        var document = analysed();

        change(document, "{\"values\": {\"positions[0].description\": \"Kopierpapier A4\"}}");

        assertThat(detail(document)
                        .get("accounts")
                        .valueStream()
                        .map(account -> account.get("place").asInt()))
                .doesNotContain(0);
    }

    // A late answer is not applied (ADR 0053): to a checked invoice none, and to a position none that says otherwise
    // than when the run took it.
    @Test
    void aLateAnswerIsNotApplied() throws IOException {
        var document = analysed();
        var parts = new HashMap<String, String>();
        taken(document)
                .at("/positions/0/parts")
                .properties()
                .forEach(part -> parts.put(part.getKey(), part.getValue().asString()));
        var run = superuser
                .sql("select id from analysis_runs where document_id = ? and pipeline = 'ACCOUNTS'")
                .param(document)
                .query(UUID.class)
                .single();
        var changed = new HashMap<>(parts);
        changed.put("description", "Etwas anderes");
        assertThat(assign(document, run, changed, "4980")).isZero();
        assertThat(assign(document, run, parts, "4980")).isOne();

        accountsRight(document);
        post("/api/organizations/current/invoices/{id}/check", invoiceId(document));
        assertThat(assign(document, run, parts, "4985")).isZero();
        assertThat(detail(document).get("accounts").get(0).get("account").asString())
                .isEqualTo("4980");
    }

    // An account chosen again is a change of its own, with its audit entry, even when it is the same account.
    @Test
    void anAccountChosenAgainIsAuditedEvenWhenItIsTheSame() throws IOException {
        var document = analysed();
        var parts = new HashMap<String, String>();
        taken(document)
                .at("/positions/0/parts")
                .properties()
                .forEach(part -> parts.put(part.getKey(), part.getValue().asString()));

        assign(document, UUID.randomUUID(), parts, "4980");
        assign(document, UUID.randomUUID(), parts, "4980");

        assertThat(superuser
                        .sql("""
                                select count(*) from audit_log
                                where tenant_id = ? and action = 'invoice.accounts_assigned' and target_id = ?""")
                        .params(accountant.organizationId(), invoiceId(document))
                        .query(Integer.class)
                        .single())
                .isEqualTo(3);
    }

    // A person's change locks the invoice, then stops the run; the run's end takes the invoice before its run, so the
    // two never wait for each other: the change goes through while the run ends.
    @Test
    void aChangeWhileTheRunEndsWaitsForNeither() throws Exception {
        var document = analysed();
        // Answered by the recordings as the first run was: they do not depend on the counterparty.
        change(document, "{\"values\": {\"sender.name\": \"Kaiser Bürobedarf AG\"}}");
        var run = superuser
                .sql("select id from analysis_runs where document_id = ? and status = 'QUEUED'")
                .param(document)
                .query(UUID.class)
                .single();
        var invoice = invoiceId(document);
        var locked = new CompletableFuture<Void>();
        var person = CompletableFuture.runAsync(() -> transaction.executeWithoutResult(
                status -> rowLevelSecurity.inTenant(accountant.organizationId(), () -> {
                    jdbc.sql("select id from invoices where id = ? for update")
                            .param(invoice)
                            .query(UUID.class)
                            .single();
                    locked.complete(null);
                    waitForTheWorker();
                    // As stopping the run does after a person's change.
                    return jdbc.sql("update analysis_runs set status = 'CANCELLED' where id = ?")
                            .param(run)
                            .update();
                })));
        locked.get(10, TimeUnit.SECONDS);

        var worker = CompletableFuture.runAsync(this.worker::work);

        person.get(30, TimeUnit.SECONDS);
        worker.get(30, TimeUnit.SECONDS);
        // Neither was the database's victim: the worker's end, had it been, would have failed the run.
        assertThat(runs(document)).doesNotContain("FAILED");
    }

    // Until the worker waits for a lock, or for long enough that it would have.
    private void waitForTheWorker() {
        var until = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        while (System.nanoTime() < until
                && superuser
                                .sql("select count(*) from pg_stat_activity where wait_event_type = 'Lock'")
                                .query(Integer.class)
                                .single()
                        == 0) {
            Thread.onSpinWait();
        }
    }

    private int assign(UUID document, UUID run, Map<String, String> parts, String account) {
        var chosen = new PositionAccounts.Chosen(
                0, parts, account, 90, "Ein später Grund.", true, true, "401", List.of(), null, null, List.of(), false);
        return transaction.execute(status -> rowLevelSecurity.inTenant(
                accountant.organizationId(),
                () -> positionAccounts.assign(accountant.organizationId(), document, run, List.of(chosen))));
    }

    // No accounts for values that may be read wrong (#433): an invoice whose reading has a doubt waits for a person.
    @Test
    void anInvoiceWithDoubtsWaits() throws IOException {
        var document = analysed("Kaiser_RE-2026-11-4833_Rechenfehler.pdf");

        assertThat(detail(document).get("status").asString()).isEqualTo("ACTION_NEEDED");
        assertThat(runs(document)).isEmpty();
        assertThat(detail(document).get("accountAssignment").asString()).isEqualTo("WAITING");
    }

    // Information stops nothing (ADR 0062): an invoice whose every value is below its organization's thresholds, and
    // whose IBAN's check digits do not fit, is analysed and gets its accounts.
    @Test
    void anInvoiceWithOnlyInformationIsAnalysedAndGetsItsAccounts() throws IOException {
        superuser
                .sql("insert into analysis_thresholds (tenant_id, average, minimum) values (?, 100, 100)")
                .param(accountant.organizationId())
                .update();
        var document = analysed();

        var invoice = detail(document);
        var marked = invoice.get("values")
                .valueStream()
                .filter(value -> value.get("doubts").toString().contains("LOW_CONFIDENCE"))
                .toList();
        assertThat(marked).isNotEmpty().allMatch(value -> value.get("stops").isEmpty());
        assertThat(invoice.get("averageConfidence").asInt())
                .isLessThan(invoice.get("averageThreshold").asInt());
        assertThat(invoice.get("status").asString()).isEqualTo("ANALYSED");
        assertThat(invoice.get("openDoubts").isEmpty()).isTrue();
        assertThat(runs(document)).containsExactly("DONE");

        // Without an assignment yet, an IBAN whose check digits do not fit holds its first one back no more.
        forgetAssignment(document);
        var unassigned = document;
        change(unassigned, "{\"values\": {\"payment.iban\": \"DE89370400440532013001\"}}");

        assertThat(value(detail(unassigned), "payment.iban").get("doubts").toString())
                .contains("IBAN_CHECK_DIGITS");
        assertThat(detail(unassigned).get("status").asString()).isEqualTo("ANALYSED");
        assertThat(runs(unassigned)).containsExactly("QUEUED");
    }

    // An invoice that has no assignment yet, its reading's doubt cleared: its first run starts.
    @Test
    void clearingTheDoubtOfAnInvoiceWithoutAnAssignmentStartsItsFirst() throws IOException {
        var document = withoutAssignment();
        change(document, "{\"values\": {\"identity.invoiceDate\": \"Mitte November\"}}");
        assertThat(runs(document)).isEmpty();
        assertThat(detail(document).get("accountAssignment").asString()).isEqualTo("WAITING");

        change(document, "{\"values\": {\"identity.invoiceDate\": \"16.11.2026\"}}");

        assertThat(runs(document)).containsExactly("QUEUED");
        assertThat(detail(document).get("accountAssignment").asString()).isEqualTo("RUNNING");
    }

    // Waiting for its accounts, it is not checked (#492); one checked before its assignment ran, as before that rule,
    // keeps what was checked and says none ran, not that it waits for a person.
    @Test
    void anInvoiceCheckedBeforeItsAssignmentRanSaysNoneRan() throws IOException {
        var document = withoutAssignment();
        change(document, "{\"values\": {\"identity.invoiceDate\": \"Mitte November\"}}");
        assertThat(mvc.post()
                        .uri("/api/organizations/current/invoices/{id}/check", invoiceId(document))
                        .with(accountant.accessToken()))
                .hasStatus(HttpStatus.UNPROCESSABLE_CONTENT);

        superuser
                .sql("update invoices set checked_at = now(), checked_by = ? where id = ?")
                .params(accountant.userId(), invoiceId(document))
                .update();

        assertThat(detail(document).get("status").asString()).isEqualTo("ACTION_NEEDED");
        assertThat(runs(document)).isEmpty();
        assertThat(detail(document).get("accountAssignment").asString()).isEqualTo("NONE");
    }

    @Test
    void onlyWhatTheAccountsDependOnStartsItAgainCancellingARunUnderWay() throws IOException {
        var document = analysed();

        change(document, "{\"values\": {\"payment.reference\": \"RE-4820\"}}");
        assertThat(runs(document)).containsExactly("DONE");

        change(document, "{\"values\": {\"positions[0].description\": \"Kopierpapier A4\"}}");
        change(document, "{\"values\": {\"positions[0].description\": \"Kopierpapier A3\"}}");

        assertThat(runs(document)).containsExactly("DONE", "CANCELLED", "QUEUED");
        worker.work();
        assertThat(taken(document).at("/positions/0/parts/description").asString())
                .isEqualTo("Kopierpapier A3");
    }

    // A setting the accounts depend on, such as being a small business, counts once the invoice changes (#538).
    @Test
    void aChangedSettingCountsWhenTheInvoiceChanges() throws IOException {
        var document = analysed();
        superuser.sql("""
                        insert into organization_tax_ids (tenant_id, small_business) values (?, true)
                        on conflict (tenant_id) do update set small_business = true""").param(accountant.organizationId()).update();

        change(document, "{\"values\": {\"payment.reference\": \"RE-4820\"}}");

        assertThat(runs(document)).containsExactly("DONE", "QUEUED");
    }

    // A person may ask for the accounts again, as after a changed setting (#538): a run whatever the inputs, with an
    // audit entry; the accounts a person chose stay. A checked invoice keeps its accounts.
    @Test
    void aPersonAsksForTheAccountsAgain() throws IOException {
        var document = analysed();
        assertThat(mvc.put()
                        .uri("/api/organizations/current/invoices/{id}/positions/0/account", invoiceId(document))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"account\": \"4980\", \"bookingKey\": \"401\"}")
                        .with(accountant.accessToken()))
                .hasStatusOk();

        assertThat(assignAgain(document)).hasStatus(HttpStatus.NO_CONTENT);
        assertThat(runs(document)).containsExactly("DONE", "QUEUED");
        assertThat(AuditTrail.actions(superuser, accountant.organizationId()))
                .last()
                .isEqualTo("invoice.accounts_assigned_again");
        worker.work();
        assertThat(runs(document)).containsExactly("DONE", "DONE");
        assertThat(superuser
                        .sql("select account from invoice_position_accounts where invoice_id = ? and place = 0")
                        .param(invoiceId(document))
                        .query(String.class)
                        .single())
                .isEqualTo("4980");

        accountsRight(document);
        post("/api/organizations/current/invoices/{id}/check", invoiceId(document));
        assertThat(assignAgain(document)).hasStatus(HttpStatus.CONFLICT);
        assertThat(runs(document)).containsExactly("DONE", "DONE");
    }

    // Asked twice while the run for the same inputs is under way: that run goes on, its model calls paid already.
    @Test
    void askingAgainKeepsTheRunUnderWayForTheSame() throws IOException {
        var document = analysed();

        assertThat(assignAgain(document)).hasStatus(HttpStatus.NO_CONTENT);
        assertThat(assignAgain(document)).hasStatus(HttpStatus.NO_CONTENT);

        assertThat(runs(document)).containsExactly("DONE", "QUEUED");
    }

    // What the proposals depend on, not how it is ordered: the same lines of business in another order start nothing.
    @Test
    void theLinesOfBusinessInAnotherOrderAreNoChange() throws IOException {
        lines("{\"lines\": [{\"code\": \"RETAIL\"}, {\"code\": \"CRAFTS\"}], \"main\": 0}");
        var document = analysed();

        lines("{\"lines\": [{\"code\": \"CRAFTS\"}, {\"code\": \"RETAIL\"}], \"main\": 1}");
        change(document, "{\"values\": {\"payment.reference\": \"RE-4820\"}}");
        assertThat(runs(document)).containsExactly("DONE");

        lines("{\"lines\": [{\"code\": \"CRAFTS\"}, {\"code\": \"RETAIL\"}], \"main\": 0}");
        change(document, "{\"values\": {\"payment.reference\": \"RE-4821\"}}");
        assertThat(runs(document)).containsExactly("DONE", "QUEUED");
    }

    private void lines(String body) {
        assertThat(mvc.put()
                        .uri("/api/organizations/current/settings/lines-of-business")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body)
                        .with(owner.accessToken()))
                .hasStatusOk();
    }

    @Test
    void onlyAnInvoiceOfTheOrganizationIsAssignedAgain() throws IOException {
        var document = analysed();
        var stranger = fixtures.member(fixtures.organization(), "ACCOUNTANT");

        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/analysis/assign-accounts", document)
                        .with(stranger.accessToken()))
                .hasStatus(HttpStatus.NOT_FOUND);
        assertThat(runs(document)).containsExactly("DONE");
    }

    // The change made while the reading had a doubt is not lost: the assignment the cleared doubt starts takes it.
    @Test
    void aPositionChangedWhileInDoubtIsAssignedOnceTheDoubtIsCleared() throws IOException {
        var document = analysed();
        change(document, "{\"values\": {\"identity.invoiceDate\": \"Mitte November\"}}");
        change(document, "{\"values\": {\"positions[0].description\": \"Kopierpapier A4\"}}");
        assertThat(runs(document)).containsExactly("DONE");

        change(document, "{\"values\": {\"identity.invoiceDate\": \"16.11.2026\"}}");

        assertThat(runs(document)).containsExactly("DONE", "QUEUED");
        worker.work();
        assertThat(taken(document).at("/positions/0/parts/description").asString())
                .isEqualTo("Kopierpapier A4");
    }

    @Test
    void aDoubtStopsTheRunUnderWay() throws IOException {
        var document = analysed();
        change(document, "{\"values\": {\"positions[0].description\": \"Kopierpapier A4\"}}");

        change(document, "{\"values\": {\"identity.invoiceDate\": \"Mitte November\"}}");

        assertThat(runs(document)).containsExactly("DONE", "CANCELLED");
        assertThat(detail(document).get("accountAssignment").asString()).isEqualTo("DONE");
    }

    // Learning goes by the counterparty, and the booking key by the tax case: both are what the accounts depend on.
    @Test
    void aCorrectedCounterpartyStartsItAgain() throws IOException {
        var document = analysed();

        change(document, "{\"values\": {\"sender.name\": \"Kaiser Bürobedarf AG\"}}");

        assertThat(runs(document)).containsExactly("DONE", "QUEUED");
    }

    // An invoice is checked once its accounts are chosen (ADR 0053): a check while they are being chosen is refused and
    // leaves the run, and taking a check back with nothing changed starts none.
    @Test
    void checkingWaitsForTheAccountsBeingChosen() throws IOException {
        var document = analysed();
        // A change the recordings answer, so the run reaches its end.
        change(document, "{\"values\": {\"sender.name\": \"Kaiser Bürobedarf AG\"}}");

        assertThat(mvc.post()
                        .uri("/api/organizations/current/invoices/{id}/check", invoiceId(document))
                        .with(accountant.accessToken()))
                .hasStatus(HttpStatus.UNPROCESSABLE_CONTENT);
        assertThat(runs(document)).containsExactly("DONE", "QUEUED");

        worker.work();
        accountsRight(document);
        post("/api/organizations/current/invoices/{id}/check", invoiceId(document));
        assertThat(mvc.delete()
                        .uri("/api/organizations/current/invoices/{id}/check", invoiceId(document))
                        .with(accountant.accessToken()))
                .hasStatus2xxSuccessful();
        assertThat(runs(document)).containsExactly("DONE", "DONE");
    }

    // Trash and restore are no way around the limit on runs started again, for the assignment as for the reading.
    @Test
    void restoringCountsAgainstTheLimitOnRunsStartedAgain() throws IOException {
        var document = analysed();
        change(document, "{\"values\": {\"positions[0].description\": \"Kopierpapier A4\"}}");
        post("/api/organizations/current/documents/{id}/discard", document);
        rateLimiter.consume(
                AnalysisRateLimits.RUNS_AGAIN_PER_ORGANIZATION,
                accountant.organizationId().toString(),
                AnalysisRateLimits.RUNS_AGAIN_PER_ORGANIZATION.requests());

        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/restore", document)
                        .with(accountant.accessToken()))
                .hasStatus(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(runs(document)).containsExactly("DONE", "CANCELLED");
    }

    @Test
    void theTrashCancelsItAndARestoreStartsItAgain() throws IOException {
        var document = analysed();
        change(document, "{\"values\": {\"positions[0].description\": \"Kopierpapier A4\"}}");

        post("/api/organizations/current/documents/{id}/discard", document);
        assertThat(runs(document)).containsExactly("DONE", "CANCELLED");

        post("/api/organizations/current/documents/{id}/restore", document);
        assertThat(runs(document)).containsExactly("DONE", "CANCELLED", "QUEUED");
    }

    private UUID analysed() throws IOException {
        return analysed(INVOICE);
    }

    // An invoice recorded without an assignment run, as one recorded before every organization booked with a chart.
    private UUID withoutAssignment() throws IOException {
        var document = analysed();
        forgetAssignment(document);
        return document;
    }

    private void forgetAssignment(UUID document) {
        superuser
                .sql("delete from invoice_position_accounts where invoice_id = ?")
                .param(invoiceId(document))
                .update();
        superuser
                .sql("delete from analysis_runs where document_id = ? and pipeline = 'ACCOUNTS'")
                .param(document)
                .update();
    }

    // As a person leaves them, each account right: nothing holds the check back (ADR 0053).
    private void accountsRight(UUID document) {
        superuser
                .sql("update invoice_position_accounts set doubts = '{}' where invoice_id = ?")
                .param(invoiceId(document))
                .update();
    }

    private UUID analysed(String sample) throws IOException {
        var document = fixtures.upload(
                accountant, sample, new ClassPathResource("analysis/samples/" + sample).getContentAsByteArray());
        worker.work();
        return document;
    }

    private void change(UUID document, String body) {
        assertThat(mvc.patch()
                        .uri("/api/organizations/current/invoices/{id}/values", invoiceId(document))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body)
                        .with(accountant.accessToken()))
                .hasStatusOk();
    }

    private org.springframework.test.web.servlet.assertj.MvcTestResult assignAgain(UUID document) {
        return mvc.post()
                .uri("/api/organizations/current/documents/{id}/analysis/assign-accounts", document)
                .with(accountant.accessToken())
                .exchange();
    }

    private void post(String uri, UUID id) {
        assertThat(mvc.post().uri(uri, id).with(accountant.accessToken())).hasStatus2xxSuccessful();
    }

    /** The statuses of the document's assignment runs, oldest first. */
    private List<String> runs(UUID document) {
        return superuser.sql("""
                        select status from analysis_runs where document_id = ? and pipeline = 'ACCOUNTS'
                        order by created_at, id""").param(document).query(String.class).list();
    }

    /** What the last run's first step took. */
    private JsonNode taken(UUID document) {
        return output(document, "take");
    }

    /** What a step of the last run gave. */
    private JsonNode output(UUID document, String step) {
        return json.readTree(
                superuser.sql("""
                        select s.output from analysis_steps s join analysis_runs r on r.id = s.run_id
                        where r.document_id = ? and r.pipeline = 'ACCOUNTS' and s.step = ? and s.status = 'DONE'
                        order by r.created_at desc, r.id desc limit 1""").params(document, step).query(String.class).single());
    }

    private UUID invoiceId(UUID document) {
        return superuser
                .sql("select id from invoices where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
    }

    private JsonNode detail(UUID document) {
        return json.readTree(mvc.get()
                .uri("/api/organizations/current/invoices/{id}", invoiceId(document))
                .with(accountant.accessToken())
                .exchange()
                .getResponse()
                .getContentAsByteArray());
    }

    private JsonNode analysis(UUID document) {
        return json.readTree(mvc.get()
                        .uri("/api/organizations/current/documents/analysis?documentId=" + document)
                        .with(accountant.accessToken())
                        .exchange()
                        .getResponse()
                        .getContentAsByteArray())
                .get(0);
    }

    private static JsonNode value(JsonNode invoice, String field) {
        return invoice.get("values")
                .valueStream()
                .filter(value -> value.get("field").asString().equals(field))
                .findFirst()
                .orElseThrow(() -> new AssertionError("No value " + field));
    }
}
