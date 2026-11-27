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
 * rechnum's standard charts, used as they are, and an organization's named copies (#456, ADR 0055): a copy keeps only
 * what differs from its standard, and the chart in use is a standard or a copy.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class ChartCopiesTest {

    private static final String CHARTS = "/api/organizations/current/charts";
    private static final String CHART = "/api/organizations/current/settings/chart";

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

    // The standards, SKR 04 not yet offered; no copy until the organization makes one.
    @Test
    void listsTheStandardsAndNoCopyYet() {
        var charts = read(viewer, CHARTS);

        assertThat(charts.at("/standards/0/chart").asString()).isEqualTo("SKR03");
        assertThat(charts.at("/standards/0/offered").asBoolean()).isTrue();
        assertThat(charts.at("/standards/0/accounts").asInt()).isEqualTo(1101);
        assertThat(charts.at("/standards/1/chart").asString()).isEqualTo("SKR04");
        assertThat(charts.at("/standards/1/offered").asBoolean()).isFalse();
        assertThat(charts.get("copies").isEmpty()).isTrue();
        // rechnum's categories, each with the invoices its accounts are proposed for, in the chart's order.
        assertThat(charts.at("/categories/0/code").asString()).isEqualTo("EXPENSE");
        assertThat(charts.at("/categories/0/invoices").toString()).isEqualTo("[\"INCOMING\"]");
        assertThat(charts.at("/categories/0/kinds").toString())
                .isEqualTo("[\"RECHNUNG\",\"SCHLUSSRECHNUNG\",\"QUITTUNG\",\"GUTSCHRIFT\"]");
        assertThat(charts.get("categories")).hasSize(9);
        // A standard's accounts as rechnum ships them; none of SKR 04 yet.
        var accounts = read(viewer, CHARTS + "/standards/SKR03/accounts");
        assertThat(accounts.size()).isEqualTo(1101);
        assertThat(get(viewer, CHARTS + "/standards/SKR04/accounts")).hasStatus(HttpStatus.NOT_FOUND);
    }

    // A copy with a name of its own, once whatever the case; at first the standard's accounts, none changed.
    @Test
    void copiesAStandardIntoACopyWithANameOfItsOwn() {
        var copy = json(copy(owner, "{\"fromStandard\": \"SKR03\", \"name\": \"  SKR 03   Fahrradwerkstatt \"}")
                .assertThat()
                .hasStatus(HttpStatus.CREATED));

        assertThat(copy.get("name").asString()).isEqualTo("SKR 03 Fahrradwerkstatt");
        assertThat(copy.get("standard").asString()).isEqualTo("SKR03");
        var accounts = read(viewer, CHARTS + "/copies/" + copy.get("id").asString() + "/accounts");
        assertThat(accounts.size()).isEqualTo(1101);
        assertThat(accounts.valueStream()
                        .noneMatch(account -> account.get("changed").asBoolean()))
                .isTrue();

        assertThat(copy(owner, "{\"fromStandard\": \"SKR03\", \"name\": \"skr 03 fahrradwerkstatt\"}"))
                .hasStatus(HttpStatus.CONFLICT);
        assertThat(copy(owner, "{\"fromStandard\": \"SKR03\", \"name\": \"  \"}"))
                .hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(copy(owner, "{\"fromStandard\": \"SKR04\", \"name\": \"SKR 04\"}"))
                .hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(copy(owner, "{\"name\": \"Nichts\"}")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(changes("chart.copy_added")).containsExactly("name:->SKR 03 Fahrradwerkstatt", "standard:->SKR03");
        assertThat(AuditTrail.actions(superuser, organization)).containsOnlyOnce("chart.copy_added");
    }

    // A copy keeps only what differs: the standard's accounts for every other one, and its own.
    @Test
    void aCopyReadsAsItsStandardWithWhatItChanged() {
        var id = copyId("Werkstatt");
        superuser
                .sql("""
                        insert into chart_copy_accounts (tenant_id, copy_id, number, name, category, description,
                            fits_for, not_for, own, unused)
                        values (?, ?, '4930', 'Bürobedarf und Druckerzubehör', null, null, null, null, false, false),
                               (?, ?, '4989', 'Fahrradzubehör Werkstatt', 'EXPENSE', 'Kleinteile, die verbaut werden.',
                                array['Schläuche'], array['Fahrräder zum Verkauf (3400)'], true, false),
                               (?, ?, '4985', null, null, null, null, null, false, true)""")
                .params(organization, id, organization, id, organization, id)
                .update();

        var accounts = read(viewer, CHARTS + "/copies/" + id + "/accounts");
        assertThat(accounts.size()).isEqualTo(1102);
        var office = account(accounts, "4930");
        assertThat(office.get("name").asString()).isEqualTo("Bürobedarf und Druckerzubehör");
        assertThat(office.get("changed").asBoolean()).isTrue();
        // What it did not change is the standard's.
        assertThat(office.get("category").asString()).isEqualTo("EXPENSE");
        assertThat(office.get("fitsFor").size()).isGreaterThanOrEqualTo(5);
        assertThat(account(accounts, "4989").get("own").asBoolean()).isTrue();
        assertThat(account(accounts, "4985").get("unused").asBoolean()).isTrue();
        assertThat(account(accounts, "4985").get("changed").asBoolean()).isFalse();
        var listed = read(viewer, CHARTS).at("/copies/0");
        assertThat(listed.get("changed").asInt()).isEqualTo(1);
        assertThat(listed.get("own").asInt()).isEqualTo(1);
        assertThat(listed.get("unused").asInt()).isEqualTo(1);

        // Copied, a copy takes what it changed along.
        var again = json(copy(owner, "{\"fromCopy\": \"" + id + "\", \"name\": \"Werkstatt 2\"}")
                .assertThat()
                .hasStatus(HttpStatus.CREATED));
        assertThat(again.get("own").asInt()).isEqualTo(1);
        assertThat(again.get("standard").asString()).isEqualTo("SKR03");
    }

    // A change of any part of an account is one, the description alone too; a change of an account the standard no
    // longer has goes with it, rather than reading as an account without a name.
    @Test
    void anyPartChangedIsAChangeAndOneTheStandardLostIsGone() {
        var id = copyId("Werkstatt");
        superuser.sql("""
                        insert into chart_copy_accounts (tenant_id, copy_id, number, name, category, description,
                            fits_for, not_for, own, unused)
                        values (?, ?, '4930', null, null, 'Nur Druckerpatronen.', null, null, false, false),
                               (?, ?, '0001', null, null, null, null, null, false, true)""").params(organization, id, organization, id).update();

        var accounts = read(viewer, CHARTS + "/copies/" + id + "/accounts");
        var office = account(accounts, "4930");
        assertThat(office.get("description").asString()).isEqualTo("Nur Druckerpatronen.");
        assertThat(office.get("name").asString()).isEqualTo("Bürobedarf");
        assertThat(office.get("changed").asBoolean()).isTrue();
        assertThat(accounts.size()).isEqualTo(1101);
        assertThat(accounts.valueStream().map(account -> account.get("number").asString()))
                .doesNotContain("0001");
        assertThat(read(viewer, CHARTS).at("/copies/0/changed").asInt()).isEqualTo(1);
    }

    // Characters, as people count them: 80 of them fit, emoji too; 81 do not.
    @Test
    void aNameOfEightyCharactersFits() {
        var emoji = "🚲".repeat(80);
        assertThat(copy(owner, "{\"fromStandard\": \"SKR03\", \"name\": \"" + emoji + "\"}"))
                .hasStatus(HttpStatus.CREATED);
        assertThat(copy(owner, "{\"fromStandard\": \"SKR03\", \"name\": \"" + "x".repeat(81) + "\"}"))
                .hasStatus(HttpStatus.BAD_REQUEST);
    }

    // A copy is not deleted while it is being chosen: the delete waits for the choice, and then refuses.
    @Test
    void aDeleteWaitsForAChoiceUnderWay() throws Exception {
        var id = copyId("Werkstatt");
        superuser.sql("begin").update();
        superuser
                .sql("select pg_advisory_xact_lock(hashtextextended('chart:' || cast(? as text), 0))")
                .param(organization)
                .query((row, number) -> 0)
                .single();
        superuser
                .sql("insert into organization_charts (tenant_id, copy_id) values (?, ?)")
                .params(organization, id)
                .update();
        var pool = java.util.concurrent.Executors.newSingleThreadExecutor();
        try {
            var later = pool.submit(() -> delete(owner, id));
            // Long enough for the delete to go through, were it not held.
            Thread.sleep(500);
            assertThat(later.isDone()).isFalse();
            superuser.sql("commit").update();
            assertThat(later.get(30, java.util.concurrent.TimeUnit.SECONDS)).hasStatus(HttpStatus.CONFLICT);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void renamesACopyToANameNoOtherHas() {
        var id = copyId("Werkstatt");
        copyId("Laden");

        assertThat(put(owner, CHARTS + "/copies/" + id, "{\"name\": \"laden\"}"))
                .hasStatus(HttpStatus.CONFLICT);
        assertThat(put(owner, CHARTS + "/copies/" + id, "{\"name\": \"Werkstatt Berlin\"}"))
                .hasStatusOk();

        assertThat(read(viewer, CHARTS).at("/copies/1/name").asString()).isEqualTo("Werkstatt Berlin");
        assertThat(changes("chart.copy_renamed")).containsExactly("name:Werkstatt>Werkstatt Berlin");
    }

    // The chart in use is a standard or a copy; the copy in use cannot be deleted, another can.
    @Test
    void usesACopyAndKeepsTheOneInUse() {
        var id = copyId("Werkstatt");

        assertThat(put(owner, CHART, "{\"copy\": \"" + id + "\"}")).hasStatusOk();
        var inUse = read(viewer, CHART);
        assertThat(inUse.get("chart").isNull()).isTrue();
        assertThat(inUse.at("/copy/name").asString()).isEqualTo("Werkstatt");
        assertThat(delete(owner, id)).hasStatus(HttpStatus.CONFLICT);

        assertThat(put(owner, CHART, "{\"chart\": \"SKR03\"}")).hasStatusOk();
        assertThat(delete(owner, id)).hasStatus(HttpStatus.NO_CONTENT);
        assertThat(read(viewer, CHARTS).get("copies").isEmpty()).isTrue();
        assertThat(changes("organization.chart_changed"))
                .containsExactly("chart:SKR03>\"Werkstatt\"", "chart:\"Werkstatt\">SKR03");
        assertThat(changes("chart.copy_deleted")).containsExactly("name:Werkstatt>-", "standard:SKR03>-");
        assertThat(put(owner, CHART, "{\"chart\": \"SKR03\", \"copy\": \"" + id + "\"}"))
                .hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(put(owner, CHART, "{\"copy\": \"" + id + "\"}")).hasStatus(HttpStatus.NOT_FOUND);
    }

    // Another organization's copy is none of its business; only owners and admins copy.
    @Test
    void aCopyIsTheOrganizationsAlone() {
        var id = copyId("Werkstatt");
        var other = fixtures.member(fixtures.organization(), "OWNER");

        assertThat(get(other, CHARTS + "/copies/" + id + "/accounts")).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(put(other, CHART, "{\"copy\": \"" + id + "\"}")).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(delete(other, id)).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(read(other, CHARTS).get("copies").isEmpty()).isTrue();
        assertThat(copy(viewer, "{\"fromStandard\": \"SKR03\", \"name\": \"Lesen\"}"))
                .hasStatus(HttpStatus.FORBIDDEN);
    }

    private UUID copyId(String name) {
        return UUID.fromString(json(copy(owner, "{\"fromStandard\": \"SKR03\", \"name\": \"" + name + "\"}")
                        .assertThat()
                        .hasStatus(HttpStatus.CREATED))
                .get("id")
                .asString());
    }

    private static JsonNode account(JsonNode accounts, String number) {
        return accounts.valueStream()
                .filter(account -> account.get("number").asString().equals(number))
                .findFirst()
                .orElseThrow();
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

    private JsonNode json(MvcTestResult result) {
        return json.readTree(result.getResponse().getContentAsByteArray());
    }

    private JsonNode json(org.springframework.test.web.servlet.assertj.MvcTestResultAssert result) {
        return json.readTree(result.actual().getResponse().getContentAsByteArray());
    }

    private JsonNode read(Member member, String uri) {
        return json(get(member, uri));
    }

    private MvcTestResult get(Member member, String uri) {
        return mvc.get().uri(uri).with(member.accessToken()).exchange();
    }

    private MvcTestResult copy(Member member, String body) {
        return mvc.post()
                .uri(CHARTS + "/copies")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .with(member.accessToken())
                .exchange();
    }

    private MvcTestResult put(Member member, String uri, String body) {
        return mvc.put()
                .uri(uri)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .with(member.accessToken())
                .exchange();
    }

    private MvcTestResult delete(Member member, UUID id) {
        return mvc.delete()
                .uri(CHARTS + "/copies/" + id)
                .with(member.accessToken())
                .exchange();
    }
}
