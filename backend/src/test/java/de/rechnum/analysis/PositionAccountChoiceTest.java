package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import de.rechnum.invoice.PositionAccounts;
import de.rechnum.ratelimit.RateLimit;
import de.rechnum.ratelimit.RateLimiter;
import de.rechnum.tenancy.RowLevelSecurity;
import java.io.IOException;
import java.time.Duration;
import java.util.HashMap;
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
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * What the invoice window shows of each position's account and what a person does with it (ADR 0053): "Warum?", a
 * person's choice that stands, and the check that waits until every account is right.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class PositionAccountChoiceTest {

    private static final String INVOICE = "Kaiser_RE-2026-11-4820_Skonto.pdf";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private RateLimiter rateLimiter;

    @Autowired
    private AnalysisWorker worker;

    @Autowired
    private JsonMapper json;

    @Autowired
    private PositionAccounts positionAccounts;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private RowLevelSecurity rowLevelSecurity;

    private DocumentFixtures fixtures;
    private Member accountant;
    private Member viewer;
    private UUID document;
    private UUID invoice;

    @BeforeEach
    void analysed() throws IOException {
        fixtures = new DocumentFixtures(mvc, superuser);
        superuser.sql("delete from analysis_queue").update();
        var organization = fixtures.organization();
        accountant = fixtures.member(organization, "ACCOUNTANT");
        viewer = fixtures.member(organization, "VIEWER");
        document = fixtures.upload(
                accountant, INVOICE, new ClassPathResource("analysis/samples/" + INVOICE).getContentAsByteArray());
        worker.work();
        invoice = superuser
                .sql("select id from invoices where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
    }

    // "Warum?": how the analysis described the position and the accounts it chose among, the nearest first.
    @Test
    void eachAccountComesWithItsDescriptionAndCandidates() {
        var accounts = detail().get("accounts");

        assertThat(accounts.size()).isPositive();
        for (var account : accounts) {
            assertThat(account.get("description").asString()).isNotBlank();
            assertThat(account.get("chosenByPerson").asBoolean()).isFalse();
            var similarities = account.get("candidates")
                    .valueStream()
                    .map(candidate -> candidate.get("similarity").asInt())
                    .toList();
            assertThat(similarities).isNotEmpty().isSortedAccordingTo((a, b) -> b - a);
            assertThat(similarities)
                    .allSatisfy(similarity -> assertThat(similarity).isBetween(0, 100));
        }
    }

    // A person's account stands: a later run's answer for the position as it says now is not applied, and the choice
    // is audited with the person.
    @Test
    void aPersonsAccountStandsAgainstALaterRun() {
        var chosen = choose(0, "{\"account\": \"4980\", \"bookingKey\": \"401\"}");

        assertThat(chosen).hasStatusOk();
        var account = account(json.readTree(chosen.getResponse().getContentAsByteArray()), 0);
        assertThat(account.get("account").asString()).isEqualTo("4980");
        assertThat(account.get("bookingKey").asString()).isEqualTo("401");
        assertThat(account.get("chosenByPerson").asBoolean()).isTrue();
        assertThat(account.get("doubts").isEmpty()).isTrue();
        // The analysis's "Warum?" stays: what it thought, beside what the person chose.
        assertThat(account.get("candidates").isEmpty()).isFalse();

        assertThat(assign(parts(0), "4930")).isZero();
        assertThat(account(detail(), 0).get("account").asString()).isEqualTo("4980");
        assertThat(superuser
                        .sql("""
                                select count(*) from audit_log where tenant_id = ? and action = 'invoice.account_chosen'
                                    and target_id = ? and actor_user_id = ?""")
                        .params(accountant.organizationId(), invoice, accountant.userId())
                        .query(Integer.class)
                        .single())
                .isOne();
    }

    // Why, as for a change of values: the reason in the audit entry, the person's own words only as their hash, and
    // only with the reason that asks for them.
    @Test
    void aChoiceTakesTheReasonOfTheChange() {
        // Refused before the limit is counted: a request that cannot be taken costs none.
        // As InvoiceRateLimits.CHANGES_PER_MEMBER, which the invoice module keeps to itself.
        var changes = new RateLimit("invoice-change-member", 600, Duration.ofHours(1));
        rateLimiter.consume(changes, accountant.userId() + ":" + accountant.organizationId(), changes.requests() - 1);
        assertThat(choose(0, "{\"account\": \"4980\", \"reason\": \"OTHER\"}")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(choose(0, "{\"account\": \"4980\", \"reason\": \"OTHER\"}")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(choose(0, "{\"account\": \"4980\", \"reasonText\": \"Mit Frau Kaiser geklärt\"}"))
                .hasStatus(HttpStatus.BAD_REQUEST);

        assertThat(choose(
                        0,
                        "{\"account\": \"4980\", \"bookingKey\": \"401\", \"reason\": \"OTHER\","
                                + " \"reasonText\": \"Mit Frau Kaiser geklärt\"}"))
                .hasStatusOk();

        var said = json.readTree(superuser
                .sql("""
                        select new_value::text from audit_log where tenant_id = ? and action = 'invoice.account_chosen'
                            and target_id = ?""")
                .params(accountant.organizationId(), invoice)
                .query(String.class)
                .single());
        assertThat(said.get("reason").asString()).isEqualTo("OTHER");
        assertThat(said.get("reasonTextHash").asString()).isNotBlank();
        assertThat(said.toString()).doesNotContain("Kaiser geklärt");
        assertThat(said.get("0").get("account").asString()).isEqualTo("4980");
    }

    // Once the position says otherwise, the person's account was for what it said: a new proposal takes its place.
    @Test
    void aChangedPositionTakesANewProposalOverAPersonsAccount() {
        choose(0, "{\"account\": \"4980\", \"bookingKey\": \"401\"}");
        var changed = new HashMap<>(parts(0));
        changed.put("description", "Kopierpapier A4");
        assertThat(mvc.patch()
                        .uri("/api/organizations/current/invoices/{id}/values", invoice)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"values\": {\"positions[0].description\": \"Kopierpapier A4\"}}")
                        .with(accountant.accessToken()))
                .hasStatusOk();

        assertThat(assign(changed, "4930")).isOne();
        var account = account(detail(), 0);
        assertThat(account.get("account").asString()).isEqualTo("4930");
        assertThat(account.get("chosenByPerson").asBoolean()).isFalse();
    }

    // A key against the tax case is a doubt, not a refusal (ADR 0050), and information: a person may know better, as
    // for a reverse charge whose kind no rule tells (ADR 0062).
    @Test
    void aKeyThatDoesNotFitIsMarkedAndStopsNothing() {
        choose(0, "{\"account\": \"4980\", \"bookingKey\": \"506\"}");

        assertThat(account(detail(), 0).get("doubts").valueStream().map(JsonNode::asString))
                .containsExactly("KEY_DOES_NOT_FIT");
        assertThat(account(detail(), 0).get("stops").isEmpty()).isTrue();
        assertThat(detail().get("status").asString()).isEqualTo("ANALYSED");
        assertThat(list("ACTION_NEEDED")).doesNotContain(invoice.toString());

        // An automatic account takes no key.
        choose(0, "{\"account\": \"3400\", \"bookingKey\": \"401\"}");
        assertThat(account(detail(), 0).get("doubts").valueStream().map(JsonNode::asString))
                .containsExactly("KEY_DOES_NOT_FIT");

        for (var place : places()) {
            assertThat(choose(place, "{\"account\": \"4980\", \"bookingKey\": \"401\"}"))
                    .hasStatusOk();
        }
        assertThat(detail().get("status").asString()).isEqualTo("ANALYSED");
        assertThat(list("ACTION_NEEDED")).doesNotContain(invoice.toString());
        assertThat(check()).hasStatusOk();
        // A checked invoice keeps its accounts (ADR 0046).
        assertThat(choose(0, "{\"account\": \"4930\", \"bookingKey\": \"401\"}"))
                .hasStatus(HttpStatus.CONFLICT);
    }

    // A small business deducts no input tax (§ 19 UStG, #519): the assignment keys an invoice to it with none, and a
    // person's key of input tax, or an automatic account, is information that it claims some; none is right.
    @Test
    void anInvoiceToASmallBusinessIsKeyedWithoutInputTax() throws IOException {
        var organization = fixtures.organization();
        var owner = fixtures.member(organization, "ACCOUNTANT");
        superuser
                .sql("insert into organization_tax_ids (tenant_id, small_business) values (?, true)")
                .param(organization)
                .update();
        accountant = owner;
        document = fixtures.upload(
                owner, INVOICE, new ClassPathResource("analysis/samples/" + INVOICE).getContentAsByteArray());
        worker.work();
        invoice = superuser
                .sql("select id from invoices where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();

        var accounts = detail().get("accounts");
        assertThat(accounts.size()).isPositive();
        for (var account : accounts) {
            assertThat(account.get("bookingKey").isNull())
                    .as(account.toString())
                    .isTrue();
            assertThat(account.get("doubts").valueStream().map(JsonNode::asString))
                    .doesNotContain("KEY_DOES_NOT_FIT", "KEY_NOT_DERIVED");
        }

        choose(0, "{\"account\": \"4980\", \"bookingKey\": \"401\"}");
        assertThat(account(detail(), 0).get("doubts").valueStream().map(JsonNode::asString))
                .containsExactly("KEY_SMALL_BUSINESS");
        assertThat(account(detail(), 0).get("stops").isEmpty()).isTrue();
        // Judged again as the invoice changes, still as a small business's.
        changeValues(
                "{\"values\": {\"taxNotes.smallBusiness\": \"Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.\"}}");
        changeValues("{\"values\": {\"taxNotes.smallBusiness\": \"\"}}");
        assertThat(account(detail(), 0).get("doubts").valueStream().map(JsonNode::asString))
                .containsExactly("KEY_SMALL_BUSINESS");
        choose(0, "{\"account\": \"3400\", \"bookingKey\": null}");
        assertThat(account(detail(), 0).get("doubts").valueStream().map(JsonNode::asString))
                .containsExactly("KEY_SMALL_BUSINESS");
        choose(0, "{\"account\": \"4980\", \"bookingKey\": null}");
        assertThat(account(detail(), 0).get("doubts").isEmpty()).isTrue();
    }

    // An account the organization does not use cannot be booked to: it needs action, as the list says, and holds the
    // check back. One chosen with little confidence is information (ADR 0062).
    @Test
    void onlyAnAccountThatStopsNeedsAction() {
        doubtsOfTheFirstAccount("{NOT_IN_CHART}");

        assertThat(account(detail(), 0).get("stops").toString()).isEqualTo("[\"NOT_IN_CHART\"]");
        assertThat(detail().get("status").asString()).isEqualTo("ACTION_NEEDED");
        assertThat(list("ACTION_NEEDED")).contains(invoice.toString());
        assertThat(check()).hasStatus(HttpStatus.UNPROCESSABLE_CONTENT);

        doubtsOfTheFirstAccount("{LOW_CONFIDENCE,OUTSIDE_CANDIDATES}");

        assertThat(account(detail(), 0).get("stops").isEmpty()).isTrue();
        assertThat(detail().get("status").asString()).isEqualTo("ANALYSED");
        assertThat(list("ACTION_NEEDED")).doesNotContain(invoice.toString());
        assertThat(check()).hasStatusOk();
    }

    // A code stored before it was renamed still opens the invoice, and stops it in its detail and its list alike.
    @Test
    void anAccountsDoubtNoLongerKnownStops() {
        doubtsOfTheFirstAccount("{LOW_CONFIDENCE,KEY_SINCE_RENAMED}");

        assertThat(account(detail(), 0).get("stops").toString()).isEqualTo("[\"KEY_SINCE_RENAMED\"]");
        assertThat(detail().get("status").asString()).isEqualTo("ACTION_NEEDED");
        assertThat(list("ACTION_NEEDED")).contains(invoice.toString());
    }

    private void doubtsOfTheFirstAccount(String doubts) {
        superuser
                .sql("update invoice_position_accounts set doubts = ?::text[] where invoice_id = ? and place = 0")
                .params(doubts, invoice)
                .update();
    }

    // The tax case may change after a person chose a key: the key is judged again with the invoice, both ways.
    @Test
    void aPersonsKeyIsJudgedAgainAsTheInvoiceChanges() {
        choose(0, "{\"account\": \"4980\", \"bookingKey\": \"401\"}");
        assertThat(account(detail(), 0).get("doubts").isEmpty()).isTrue();

        changeValues(
                "{\"values\": {\"taxNotes.smallBusiness\": \"Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.\"}}");

        var detail = detail();
        assertThat(detail.at("/taxCase/taxCase").asString()).isEqualTo("SMALL_BUSINESS");
        assertThat(account(detail, 0).get("doubts").valueStream().map(JsonNode::asString))
                .containsExactly("KEY_DOES_NOT_FIT");

        changeValues("{\"values\": {\"taxNotes.smallBusiness\": \"\"}}");

        assertThat(account(detail(), 0).get("doubts").isEmpty()).isTrue();
    }

    // Chosen for a position a person changed: what the analysis said of what it said before is not shown with it.
    @Test
    void anAccountChosenForAChangedPositionDropsTheOldWhy() {
        changeValues("{\"values\": {\"positions[0].description\": \"Kopierpapier A4\"}}");

        var account = account(
                json.readTree(choose(0, "{\"account\": \"4930\", \"bookingKey\": \"401\"}")
                        .getResponse()
                        .getContentAsByteArray()),
                0);

        assertThat(account.get("account").asString()).isEqualTo("4930");
        assertThat(account.get("description").isNull()).isTrue();
        assertThat(account.get("candidates").isEmpty()).isTrue();
        assertThat(account.get("confidence").asInt()).isZero();
        assertThat(account.get("reason").asString()).isEmpty();

        // The run the change started ends: the person's account stands, and what the analysis thought of the
        // position as it says now is kept with it, what learning compares it by.
        var changed = new HashMap<>(parts(0));
        assertThat(assign(changed, "4980")).isZero();
        var kept = account(detail(), 0);
        assertThat(kept.get("account").asString()).isEqualTo("4930");
        assertThat(kept.get("description").asString()).isEqualTo("Ein Blatt Papier.");
        assertThat(superuser
                        .sql(
                                "select description_hash from invoice_position_accounts where invoice_id = ? and place = 0")
                        .param(invoice)
                        .query(String.class)
                        .single())
                .isEqualTo("hash-of-the-description");
    }

    // Candidates kept before they said whether a person chose them before are read as not.
    @Test
    void candidatesKeptBeforeLearningAreStillRead() {
        superuser.sql("""
                        update invoice_position_accounts set candidates = '[{"account": "4930", "similarity": 71}]'
                        where invoice_id = ? and place = 0""").param(invoice).update();

        var candidate = account(detail(), 0).get("candidates").get(0);

        assertThat(candidate.get("account").asString()).isEqualTo("4930");
        assertThat(candidate.get("earlier").asBoolean()).isFalse();
    }

    // A person's account chosen before its description was kept by hash, as before learning: a run gives it one.
    @Test
    void aPersonsAccountWithoutTheHashOfItsDescriptionGetsIt() {
        choose(0, "{\"account\": \"4980\", \"bookingKey\": \"401\"}");
        superuser
                .sql("update invoice_position_accounts set description_hash = null where invoice_id = ? and place = 0")
                .param(invoice)
                .update();

        assertThat(assign(parts(0), "4930")).isZero();

        assertThat(superuser
                        .sql(
                                "select description_hash from invoice_position_accounts where invoice_id = ? and place = 0")
                        .param(invoice)
                        .query(String.class)
                        .single())
                .isEqualTo("hash-of-the-description");
    }

    // A position the invoice no longer has keeps its row, as nothing is deleted, but not its say in the list.
    @Test
    void theDoubtOfAPositionNoLongerThereLeavesTheList() {
        fixtures.accountsRight(document);
        superuser
                .sql("update invoice_position_accounts set doubts = '{NO_ACCOUNT}' where invoice_id = ? and place = 0")
                .param(invoice)
                .update();
        assertThat(list("ACTION_NEEDED")).contains(invoice.toString());

        superuser
                .sql("update invoice_fields set value = null where invoice_id = ? and field like 'positions[0].%'")
                .param(invoice)
                .update();

        assertThat(list("ACTION_NEEDED")).doesNotContain(invoice.toString());
    }

    // The list says what the invoice's window says of a position its assignment left without an account, once the
    // assignment ended or failed, not while it runs (#491).
    @Test
    void aPositionTheAssignmentLeftWithoutAnAccountNeedsActionInTheListToo() {
        fixtures.accountsRight(document);
        assertThat(list("ACTION_NEEDED")).doesNotContain(invoice.toString());
        superuser
                .sql("delete from invoice_position_accounts where invoice_id = ? and place = 0")
                .param(invoice)
                .update();

        for (var ended : List.of("FAILED", "DONE")) {
            lastAssignment(ended);
            assertThat(detail().get("status").asString()).isEqualTo("ACTION_NEEDED");
            assertThat(list("ACTION_NEEDED")).contains(invoice.toString());
            assertThat(list("ALL")).contains(invoice.toString());
        }

        lastAssignment("RUNNING");
        assertThat(detail().get("status").asString()).isEqualTo("ANALYSED");
        assertThat(list("ACTION_NEEDED")).doesNotContain(invoice.toString());

        // A cancelled run says nothing: the one before it is the last.
        lastAssignment("FAILED");
        superuser.sql("""
                        insert into analysis_runs (tenant_id, document_id, pipeline, status, inputs_hash)
                        select tenant_id, document_id, 'ACCOUNTS', 'CANCELLED', 'x' from invoices where id = ?""").param(invoice).update();
        assertThat(list("ACTION_NEEDED")).contains(invoice.toString());
    }

    // An account chosen for what a position said before is not its account, in the list as in the window (#491).
    @Test
    void anAccountForWhatAPositionSaidBeforeLeavesItWithoutOneInTheListToo() {
        fixtures.accountsRight(document);
        var printed = superuser
                .sql("select value from invoice_fields where invoice_id = ? and field = 'positions[0].description'")
                .param(invoice)
                .query(String.class)
                .single();
        changeValues("{\"values\": {\"positions[0].description\": \"Kopierpapier A4\"}}");
        // The assignment the change started fails: position 0 keeps only the account of what it said before.
        lastAssignment("FAILED");

        assertThat(detail().get("status").asString()).isEqualTo("ACTION_NEEDED");
        assertThat(list("ACTION_NEEDED")).contains(invoice.toString());

        // Said again as before, the account is its own again.
        changeValues("{\"values\": {\"positions[0].description\": \"" + printed + "\"}}");
        lastAssignment("FAILED");
        assertThat(detail().get("status").asString()).isEqualTo("ANALYSED");
        assertThat(list("ACTION_NEEDED")).doesNotContain(invoice.toString());
    }

    // A checked invoice stands as checked in the list, whatever its accounts, as in its window.
    @Test
    void aCheckedInvoiceDoesNotNeedActionInTheListForItsAccounts() {
        fixtures.accountsRight(document);
        assertThat(check()).hasStatusOk();
        superuser
                .sql("delete from invoice_position_accounts where invoice_id = ? and place = 0")
                .param(invoice)
                .update();
        lastAssignment("FAILED");

        assertThat(detail().get("status").asString()).isEqualTo("ANALYSED");
        assertThat(statusInTheList()).isEqualTo("ANALYSED");
    }

    private String statusInTheList() {
        return json.readTree(mvc.get()
                        .uri("/api/organizations/current/invoices")
                        .with(accountant.accessToken())
                        .exchange()
                        .getResponse()
                        .getContentAsByteArray())
                .get("invoices")
                .valueStream()
                .filter(each -> each.get("id").asString().equals(invoice.toString()))
                .findFirst()
                .orElseThrow()
                .get("status")
                .asString();
    }

    private void lastAssignment(String status) {
        superuser.sql("""
                        update analysis_runs set status = ? where id = (
                            select id from analysis_runs
                            where document_id = ? and pipeline = 'ACCOUNTS' and status <> 'CANCELLED'
                            order by created_at desc, id desc limit 1)""").params(status, document).update();
    }

    // Checked twice is checked already, whatever its accounts.
    @Test
    void aCheckedInvoiceIsCheckedAlreadyWhateverItsAccounts() {
        fixtures.accountsRight(document);
        assertThat(check()).hasStatusOk();
        superuser
                .sql("update invoice_position_accounts set doubts = '{LOW_CONFIDENCE}' where invoice_id = ?")
                .param(invoice)
                .update();

        assertThat(check()).hasStatus(HttpStatus.CONFLICT);
    }

    private void changeValues(String body) {
        assertThat(mvc.patch()
                        .uri("/api/organizations/current/invoices/{id}/values", invoice)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body)
                        .with(accountant.accessToken()))
                .hasStatusOk();
    }

    @Test
    void anAccountOutsideTheChartInUseOrAPositionNotThereIsRefused() {
        // Not in SKR 03.
        assertThat(choose(0, "{\"account\": \"0001\"}")).hasStatus(HttpStatus.UNPROCESSABLE_CONTENT);
        assertThat(choose(99, "{\"account\": \"4980\"}")).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(choose(0, "{\"account\": \"49\"}")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(choose(0, "{\"account\": \"4980\", \"bookingKey\": \"9\"}")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(mvc.put()
                        .uri("/api/organizations/current/invoices/{id}/positions/0/account", invoice)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"account\": \"4980\"}")
                        .with(viewer.accessToken()))
                .hasStatus(HttpStatus.FORBIDDEN);
        assertThat(account(detail(), 0).get("chosenByPerson").asBoolean()).isFalse();
    }

    private MvcTestResult choose(int place, String body) {
        return mvc.put()
                .uri("/api/organizations/current/invoices/{id}/positions/{place}/account", invoice, place)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .with(accountant.accessToken())
                .exchange();
    }

    private MvcTestResult check() {
        return mvc.post()
                .uri("/api/organizations/current/invoices/{id}/check", invoice)
                .with(accountant.accessToken())
                .exchange();
    }

    private int assign(Map<String, String> parts, String account) {
        var run = superuser
                .sql("select id from analysis_runs where document_id = ? and pipeline = 'ACCOUNTS' limit 1")
                .param(document)
                .query(UUID.class)
                .single();
        var chosen = new PositionAccounts.Chosen(
                0,
                parts,
                account,
                90,
                "Ein später Grund.",
                false,
                true,
                "401",
                List.of(),
                "Ein Blatt Papier.",
                "hash-of-the-description",
                List.of(new PositionAccounts.Candidate(account, 70, false)),
                false);
        return transaction.execute(status -> rowLevelSecurity.inTenant(
                accountant.organizationId(),
                () -> positionAccounts.assign(accountant.organizationId(), document, run, List.of(chosen))));
    }

    private Map<String, String> parts(int place) {
        var parts = new HashMap<String, String>();
        superuser
                .sql(
                        "select field, value from invoice_fields where invoice_id = ? and field like ? and value is not null")
                .params(invoice, "positions[" + place + "].%")
                .query((row, number) -> parts.put(
                        row.getString("field").replaceFirst("^positions\\[\\d+]\\.", ""), row.getString("value")))
                .list();
        return parts;
    }

    private List<Integer> places() {
        return detail().get("accounts")
                .valueStream()
                .map(account -> account.get("place").asInt())
                .toList();
    }

    private List<String> list(String view) {
        return json.readTree(mvc.get()
                        .uri("/api/organizations/current/invoices?view={view}", view)
                        .with(accountant.accessToken())
                        .exchange()
                        .getResponse()
                        .getContentAsByteArray())
                .get("invoices")
                .valueStream()
                .map(each -> each.get("id").asString())
                .toList();
    }

    private static JsonNode account(JsonNode detail, int place) {
        return detail.get("accounts")
                .valueStream()
                .filter(each -> each.get("place").asInt() == place)
                .findFirst()
                .orElseThrow();
    }

    private JsonNode detail() {
        return json.readTree(mvc.get()
                .uri("/api/organizations/current/invoices/{id}", invoice)
                .with(accountant.accessToken())
                .exchange()
                .getResponse()
                .getContentAsByteArray());
    }
}
