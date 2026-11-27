package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.AuditTrail;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * An organization changes the accounts of its copies (#457, ADR 0055): a standard account part by part, its own
 * accounts, accounts not used, and a changed one back to the standard; each change in the change log with its copy.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class ChartCopyAccountsTest {

    private static final String CHARTS = "/api/organizations/current/charts";
    private static final String OFFICE = """
            {"name": "Bürobedarf und Druckerzubehör", "category": "EXPENSE", "description": "%s",
             "fitsFor": %s, "notFor": %s}""";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private JsonMapper json;

    private DocumentFixtures fixtures;
    private UUID organization;
    private Member owner;
    private UUID copy;
    private JsonNode standardOffice;

    @BeforeEach
    void aCopy() {
        fixtures = new DocumentFixtures(mvc, superuser);
        organization = fixtures.organization();
        owner = fixtures.member(organization, "OWNER");
        copy = UUID.fromString(json.readTree(mvc.post()
                        .uri(CHARTS + "/copies")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"fromStandard\": \"SKR03\", \"name\": \"Werkstatt\"}")
                        .with(owner.accessToken())
                        .exchange()
                        .getResponse()
                        .getContentAsByteArray())
                .get("id")
                .asString());
        standardOffice = account("4930");
    }

    // Only what differs is kept: the name changed, the rest the standard's, and set back, no change at all.
    @Test
    void aStandardAccountKeepsOnlyWhatDiffers() {
        var changed = json(put(
                        "/accounts/4930",
                        OFFICE.formatted(
                                standardOffice.get("description").asString(),
                                standardOffice.get("fitsFor"),
                                standardOffice.get("notFor")))
                .assertThat()
                .hasStatusOk());

        assertThat(changed.get("name").asString()).isEqualTo("Bürobedarf und Druckerzubehör");
        assertThat(changed.get("changed").asBoolean()).isTrue();
        assertThat(superuser
                        .sql("select coalesce(name, '-') || ' ' || coalesce(description, '-') from chart_copy_accounts"
                                + " where copy_id = ?")
                        .param(copy)
                        .query(String.class)
                        .single())
                .isEqualTo("Bürobedarf und Druckerzubehör -");
        // In the change log with its copy, by the account's number.
        assertThat(superuser
                        .sql("select field from organization_setting_changes where chart_copy_id = ?"
                                + " and action = 'chart.account_changed'")
                        .param(copy)
                        .query(String.class)
                        .list())
                .containsExactly("4930.name");

        put("/accounts/4930", """
                        {"name": "%s", "category": "EXPENSE", "description": "%s", "fitsFor": %s, "notFor": %s}""".formatted(
                                standardOffice.get("name").asString(),
                                standardOffice.get("description").asString(),
                                standardOffice.get("fitsFor"),
                                standardOffice.get("notFor")))
                .assertThat()
                .hasStatusOk();
        assertThat(account("4930").get("changed").asBoolean()).isFalse();
        assertThat(rows()).isZero();
    }

    // Saved unedited, an account changes nothing: the standard's texts compared as the given ones are written.
    @Test
    void anAccountSavedUneditedStaysTheStandards() {
        var standard = account("2348");
        assertThat(standard.get("name").asString()).contains("  ");
        assertThat(put("/accounts/2348", unchanged(standard))).hasStatusOk();

        assertThat(account("2348").get("changed").asBoolean()).isFalse();
        assertThat(rows()).isZero();
    }

    // The rows the copy keeps decide, also those a new standard version leaves out of the merged view.
    @Test
    void theRowsTheCopyKeepsDecideOverTheMergedView() {
        // A change of an account a new standard version no longer has: its number is still taken.
        superuser
                .sql("insert into chart_copy_accounts (tenant_id, copy_id, number, name) values (?, ?, '4989', 'Alt')")
                .params(organization, copy)
                .update();
        assertThat(mvc.post()
                        .uri(CHARTS + "/copies/" + copy + "/accounts")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"number\": \"4989\", "
                                + OFFICE.formatted("Büro.", "[]", "[]").substring(1))
                        .with(owner.accessToken())
                        .exchange())
                .hasStatus(HttpStatus.CONFLICT);

        // An own account whose number a new standard version has too stays the copy's own.
        superuser.sql("""
                        insert into chart_copy_accounts
                            (tenant_id, copy_id, number, name, category, description, fits_for, not_for, own)
                        values (?, ?, '4930', 'Eigenes', 'EXPENSE', 'Eigen.', '{}', '{}', true)""").params(organization, copy).update();
        assertThat(put("/accounts/4930", OFFICE.formatted("Eigen und neu.", "[]", "[]")))
                .hasStatusOk();
        assertThat(superuser
                        .sql("select own and description = 'Eigen und neu.' from chart_copy_accounts"
                                + " where copy_id = ? and number = '4930'")
                        .param(copy)
                        .query(Boolean.class)
                        .single())
                .isTrue();
    }

    // Back to the standard; whether it is used stays.
    @Test
    void aChangedAccountGoesBackToTheStandard() {
        put("/accounts/4930", OFFICE.formatted("Nur Druckerzubehör.", "[\"Toner\"]", "[\"Drucker (0420)\"]"));
        put("/accounts/4930/unused", "{\"unused\": true}").assertThat().hasStatusOk();

        var reset = json(mvc.delete()
                .uri(CHARTS + "/copies/" + copy + "/accounts/4930/changes")
                .with(owner.accessToken())
                .exchange()
                .assertThat()
                .hasStatusOk());

        assertThat(reset.get("name").asString())
                .isEqualTo(standardOffice.get("name").asString());
        assertThat(reset.get("changed").asBoolean()).isFalse();
        assertThat(reset.get("unused").asBoolean()).isTrue();
        put("/accounts/4930/unused", "{\"unused\": false}").assertThat().hasStatusOk();
        assertThat(rows()).isZero();
        assertThat(AuditTrail.actions(superuser, organization))
                .contains("chart.account_changed", "chart.account_unused", "chart.account_reset");
    }

    // A free four-digit number, not the standard's; changed and removed; a standard account is not removed.
    @Test
    void anOwnAccountIsAddedChangedAndRemoved() {
        var own = """
                {"number": "%s", "name": "Fahrradzubehör Werkstatt", "category": "EXPENSE",
                 "description": "Kleinteile, die verbaut werden.", "fitsFor": ["Schläuche", " "], "notFor": []}""";

        assertThat(post(own.formatted("4930"))).hasStatus(HttpStatus.CONFLICT);
        assertThat(post(own.formatted("49"))).hasStatus(HttpStatus.BAD_REQUEST);
        var added = json(post(own.formatted("4989")).assertThat().hasStatus(HttpStatus.CREATED));
        assertThat(added.get("own").asBoolean()).isTrue();
        assertThat(added.get("fitsFor").size()).isEqualTo(1);
        assertThat(post(own.formatted("4989"))).hasStatus(HttpStatus.CONFLICT);

        put("/accounts/4989", OFFICE.formatted("Kleinteile.", "[]", "[]"))
                .assertThat()
                .hasStatusOk();
        assertThat(account("4989").get("name").asString()).isEqualTo("Bürobedarf und Druckerzubehör");

        assertThat(remove("4930")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(remove("4989")).hasStatus(HttpStatus.NO_CONTENT);
        assertThat(remove("4989")).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(AuditTrail.actions(superuser, organization))
                .contains("chart.account_added", "chart.account_removed");
    }

    @Test
    void refusesTextsTheAnalysisCouldNotRead() {
        assertThat(put("/accounts/4930", OFFICE.formatted(" ", "[]", "[]"))).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(put(
                        "/accounts/4930",
                        "{\"name\": \"Büro\", \"category\": \"TRAVEL\", \"description\": \"x\", \"fitsFor\": [],"
                                + " \"notFor\": []}"))
                .hasStatus(HttpStatus.BAD_REQUEST);
        var many = "[" + "\"Papier\",".repeat(30) + "\"Papier\"]";
        assertThat(put("/accounts/4930", OFFICE.formatted("Büro.", many, "[]"))).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(put("/accounts/9999", OFFICE.formatted("Büro.", "[]", "[]"))).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(rows()).isZero();
    }

    // A copy changes the accounts of its own standard: of one rechnum ships none of yet, it changes none.
    @Test
    void aCopyChangesTheAccountsOfItsOwnStandard() {
        superuser
                .sql("update chart_copies set standard = 'SKR04' where id = ?")
                .param(copy)
                .update();
        assertThat(put("/accounts/4930", OFFICE.formatted("Büro.", "[]", "[]"))).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(remove("4930")).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(rows()).isZero();
    }

    // Another organization's copy is none of its business; only owners and admins change accounts.
    @Test
    void theAccountsOfACopyAreTheOrganizationsAlone() {
        var other = fixtures.member(fixtures.organization(), "OWNER");
        assertThat(mvc.put()
                        .uri(CHARTS + "/copies/" + copy + "/accounts/4930/unused")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"unused\": true}")
                        .with(other.accessToken())
                        .exchange())
                .hasStatus(HttpStatus.NOT_FOUND);
        assertThat(mvc.put()
                        .uri(CHARTS + "/copies/" + copy + "/accounts/4930/unused")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"unused\": true}")
                        .with(fixtures.member(organization, "ACCOUNTANT").accessToken())
                        .exchange())
                .hasStatus(HttpStatus.FORBIDDEN);
        assertThat(rows()).isZero();
    }

    private int rows() {
        return superuser
                .sql("select count(*) from chart_copy_accounts where copy_id = ?")
                .param(copy)
                .query(Integer.class)
                .single();
    }

    private JsonNode account(String number) {
        return json.readTree(mvc.get()
                        .uri(CHARTS + "/copies/" + copy + "/accounts")
                        .with(owner.accessToken())
                        .exchange()
                        .getResponse()
                        .getContentAsByteArray())
                .valueStream()
                .filter(account -> account.get("number").asString().equals(number))
                .findFirst()
                .orElseThrow();
    }

    private JsonNode json(org.springframework.test.web.servlet.assertj.MvcTestResultAssert result) {
        return json.readTree(result.actual().getResponse().getContentAsByteArray());
    }

    private MvcTestResult put(String path, String body) {
        return mvc.put()
                .uri(CHARTS + "/copies/" + copy + path)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .with(owner.accessToken())
                .exchange();
    }

    private MvcTestResult post(String body) {
        return mvc.post()
                .uri(CHARTS + "/copies/" + copy + "/accounts")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .with(owner.accessToken())
                .exchange();
    }

    private MvcTestResult remove(String number) {
        return mvc.delete()
                .uri(CHARTS + "/copies/" + copy + "/accounts/" + number)
                .with(owner.accessToken())
                .exchange();
    }

    // The account's texts as the page sends them back when nothing was edited.
    private static String unchanged(JsonNode account) {
        return "{\"name\": %s, \"category\": %s, \"description\": %s, \"fitsFor\": %s, \"notFor\": %s}"
                .formatted(
                        account.get("name"),
                        account.get("category"),
                        account.get("description"),
                        account.get("fitsFor"),
                        account.get("notFor"));
    }
}
