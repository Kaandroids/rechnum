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
 * An organization keeps its chart of accounts and its lines of business in its settings (#445): every member reads
 * them, owners and admins set them, each change in the change log (ADR 0051).
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class AccountingSettingsTest {

    private static final String CHART = "/api/organizations/current/settings/chart";
    private static final String LINES = "/api/organizations/current/settings/lines-of-business";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private JsonMapper json;

    private DocumentFixtures fixtures;
    private UUID organization;
    private Member owner;
    private Member viewer;

    @BeforeEach
    void organization() {
        fixtures = new DocumentFixtures(mvc, superuser);
        organization = fixtures.organization();
        owner = fixtures.member(organization, "OWNER");
        viewer = fixtures.member(organization, "VIEWER");
    }

    // Every organization books with a chart (ADR 0058): rechnum's SKR 03 until it chooses another; SKR 03 only, until
    // rechnum has a standard SKR 04 (ADR 0055).
    @Test
    void theChartIsSkr03UntilAnotherIsChosenAndSkr03IsTheOneToChoose() {
        assertThat(read(viewer, CHART).get("chart").asString()).isEqualTo("SKR03");

        assertThat(put(owner, CHART, "{\"chart\": \"SKR04\"}")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(put(owner, CHART, "{\"chart\": null}")).hasStatus(HttpStatus.BAD_REQUEST);
        // The one in use already: no change.
        assertThat(put(owner, CHART, "{\"chart\": \"SKR03\"}")).hasStatusOk();

        assertThat(read(viewer, CHART).get("chart").asString()).isEqualTo("SKR03");
        assertThat(changes("organization.chart_changed")).isEmpty();
        assertThat(AuditTrail.actions(superuser, organization)).doesNotContain("organization.chart_changed");
    }

    @Test
    void onlyOwnersAndAdminsSetThem() {
        var accountant = fixtures.member(organization, "ACCOUNTANT");
        assertThat(put(viewer, CHART, "{\"chart\": \"SKR03\"}")).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(put(accountant, LINES, "{\"lines\": [{\"code\": \"RETAIL\"}]}"))
                .hasStatus(HttpStatus.FORBIDDEN);
        var admin = fixtures.member(organization, "ADMIN");
        assertThat(put(admin, CHART, "{\"chart\": \"SKR03\"}")).hasStatusOk();
        assertThat(put(admin, LINES, "{\"lines\": [{\"code\": \"RETAIL\"}]}")).hasStatusOk();
    }

    // Several, from the list or in own words, in the order given; with several, one is the main.
    @Test
    void severalLinesOfBusinessOneOfThemTheMain() {
        var none = read(viewer, LINES);
        assertThat(none.get("lines").isEmpty()).isTrue();
        assertThat(none.get("main").isNull()).isTrue();

        assertThat(put(owner, LINES, """
                        {"lines": [{"code": "WHOLESALE"}, {"own": "  Fahrrad   werkstatt "}, {"code": "ONLINE_RETAIL"}],
                         "main": 2}""")).hasStatusOk();

        var lines = read(viewer, LINES);
        assertThat(lines.at("/lines/0/code").asString()).isEqualTo("WHOLESALE");
        assertThat(lines.at("/lines/1/own").asString()).isEqualTo("Fahrrad werkstatt");
        assertThat(lines.at("/lines/1/code").isNull()).isTrue();
        assertThat(lines.get("main").asInt()).isEqualTo(2);
        assertThat(changes("organization.lines_of_business_changed"))
                .containsExactly(
                        "linesOfBusiness:->WHOLESALE, \"Fahrrad werkstatt\", ONLINE_RETAIL", "main:->ONLINE_RETAIL");
    }

    // Own words apart from the codes: "Retail" in own words is not RETAIL, and a code changed to its own name is a
    // change the change log and the audit log say. Any space is one, a no-break one too.
    @Test
    void ownWordsAreApartFromTheCodes() {
        assertThat(put(owner, LINES, "{\"lines\": [{\"code\": \"RETAIL\"}, {\"own\": \"Retail\"}]}"))
                .hasStatusOk();
        assertThat(put(owner, LINES, "{\"lines\": [{\"own\": \"RETAIL\"}]}")).hasStatusOk();

        assertThat(changes("organization.lines_of_business_changed"))
                .contains("linesOfBusiness:RETAIL, \"Retail\">\"RETAIL\"", "main:RETAIL>\"RETAIL\"");
        assertThat(AuditTrail.actions(superuser, organization))
                .filteredOn("organization.lines_of_business_changed"::equals)
                .hasSize(2);
        assertThat(put(
                        owner,
                        LINES,
                        "{\"lines\": [{\"own\": \"Fahrrad\u00a0werkstatt\"}, {\"own\": \"fahrrad werkstatt\"}]}"))
                .hasStatus(HttpStatus.BAD_REQUEST);
    }

    // Without one named, the first is the main.
    @Test
    void theFirstIsTheMainUnlessOneIsNamed() {
        assertThat(put(owner, LINES, "{\"lines\": [{\"code\": \"CRAFTS\"}, {\"code\": \"CONSTRUCTION\"}]}"))
                .hasStatusOk();
        assertThat(read(viewer, LINES).get("main").asInt()).isZero();
    }

    // At least one stays, as the setup requires one (#525); one with none, set up before, keeps none.
    @Test
    void atLeastOneLineOfBusinessStays() {
        assertThat(put(owner, LINES, "{\"lines\": [], \"main\": null}")).hasStatusOk();
        assertThat(changes("organization.lines_of_business_changed")).isEmpty();

        assertThat(put(owner, LINES, "{\"lines\": [{\"code\": \"CRAFTS\"}]}")).hasStatusOk();
        assertThat(put(owner, LINES, "{\"lines\": [], \"main\": null}")).hasStatus(HttpStatus.BAD_REQUEST);

        var lines = read(viewer, LINES).get("lines");
        assertThat(lines).hasSize(1);
        assertThat(lines.get(0).get("code").asString()).isEqualTo("CRAFTS");
    }

    @Test
    void refusesWhatTheAnalysisCouldNotRelyOn() {
        // Twice, whatever the case.
        assertThat(put(owner, LINES, "{\"lines\": [{\"own\": \"Imkerei\"}, {\"own\": \"IMKEREI\"}]}"))
                .hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(put(owner, LINES, "{\"lines\": [{\"code\": \"RETAIL\"}, {\"code\": \"RETAIL\"}]}"))
                .hasStatus(HttpStatus.BAD_REQUEST);
        // Neither or both.
        assertThat(put(owner, LINES, "{\"lines\": [{}]}")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(put(owner, LINES, "{\"lines\": [{\"code\": \"RETAIL\", \"own\": \"Laden\"}]}"))
                .hasStatus(HttpStatus.BAD_REQUEST);
        // Blank or longer than 80.
        assertThat(put(owner, LINES, "{\"lines\": [{\"own\": \"   \"}]}")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(put(owner, LINES, "{\"lines\": [{\"own\": \"" + "x".repeat(81) + "\"}]}"))
                .hasStatus(HttpStatus.BAD_REQUEST);
        // A main one that is none of them, a code not on the list, too many.
        assertThat(put(owner, LINES, "{\"lines\": [{\"code\": \"RETAIL\"}], \"main\": 1}"))
                .hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(put(owner, LINES, "{\"lines\": [{\"code\": \"SPACE_TRAVEL\"}]}"))
                .hasStatus(HttpStatus.BAD_REQUEST);
        var many = new StringBuilder("{\"lines\": [");
        for (var index = 0; index <= LinesOfBusinessSettings.MOST; index++) {
            many.append(index == 0 ? "" : ", ")
                    .append("{\"own\": \"Branche ")
                    .append(index)
                    .append("\"}");
        }
        assertThat(put(owner, LINES, many.append("]}").toString())).hasStatus(HttpStatus.BAD_REQUEST);

        assertThat(read(viewer, LINES).get("lines").isEmpty()).isTrue();
        assertThat(changes("organization.lines_of_business_changed")).isEmpty();
    }

    private java.util.List<String> changes(String action) {
        return superuser
                .sql("""
                        select field || ':' || coalesce(before, '-') || '>' || coalesce(after, '-')
                        from organization_setting_changes where tenant_id = ? and action = ? order by changed_at, field""")
                .params(organization, action)
                .query(String.class)
                .list();
    }

    private JsonNode read(Member member, String uri) {
        return json.readTree(mvc.get()
                .uri(uri)
                .with(member.accessToken())
                .exchange()
                .getResponse()
                .getContentAsByteArray());
    }

    private MvcTestResult put(Member member, String uri, String body) {
        return mvc.put()
                .uri(uri)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .with(member.accessToken())
                .exchange();
    }
}
