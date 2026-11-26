package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.AuditTrail;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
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
 * An organization keeps its sites in its settings (#442): every address invoices may be sent to, one the head office
 * while any is left.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class SiteSettingsTest {

    private static final String SITES = "/api/organizations/current/settings/sites";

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

    @Test
    void theFirstSiteIsTheHeadOfficeAndEveryMemberSeesThem() {
        assertThat(sites(viewer)).isEmpty();

        add(owner, "Muster GmbH", "Musterstraße 1", "10115", "Berlin");
        add(owner, "Muster GmbH · Lager Hamburg", "Hafenweg 12", "20457", "Hamburg");

        var sites = sites(viewer);
        assertThat(names(sites)).containsExactly("Muster GmbH", "Muster GmbH · Lager Hamburg");
        assertThat(sites.get(0).get("headOffice").asBoolean()).isTrue();
        assertThat(sites.get(1).get("headOffice").asBoolean()).isFalse();
        assertThat(sites.get(1).get("country").asString()).isEqualTo("DE");
        assertThat(AuditTrail.actions(superuser, organization))
                .filteredOn("organization.site_added"::equals)
                .hasSize(2);
        // Empty parts and not being the head office say nothing: only what the site has is a change.
        assertThat(lastEntry("organization.site_added"))
                .isEqualTo(json.readTree(
                        "{\"old\": null, \"new\": {\"fields\": [\"name\", \"street\", \"postcode\", \"city\"]}}"));
        add(owner, "Büro", "", "", "");
        assertThat(lastEntry("organization.site_added"))
                .isEqualTo(json.readTree("{\"old\": null, \"new\": {\"fields\": [\"name\"]}}"));
    }

    @Test
    void anotherSiteIsMadeTheHeadOfficeAndListedFirst() {
        add(owner, "Muster GmbH", "", "", "");
        var hamburg = id(add(owner, "Lager Hamburg", "", "", ""), "Lager Hamburg");

        assertThat(mvc.post()
                        .uri(SITES + "/" + hamburg + "/head-office")
                        .with(owner.accessToken())
                        .exchange())
                .hasStatusOk();

        var sites = sites(viewer);
        assertThat(names(sites)).containsExactly("Lager Hamburg", "Muster GmbH");
        assertThat(sites.get(0).get("headOffice").asBoolean()).isTrue();
        assertThat(sites.get(1).get("headOffice").asBoolean()).isFalse();
        assertThat(lastEntry("organization.head_office_changed"))
                .isEqualTo(json.readTree("{\"old\": null, \"new\": {\"fields\": [\"headOffice\"]}}"));
        // The change log says which was the head office before, and which is it now.
        assertThat(superuser.sql("""
                                select s.name || ':' || coalesce(c.before, '-') || '>' || coalesce(c.after, '-')
                                from organization_setting_changes c join organization_sites s on s.id = c.site_id
                                where c.action = 'organization.head_office_changed' and c.tenant_id = ? order by s.name""").param(organization).query(String.class).list())
                .containsExactly("Lager Hamburg:->true", "Muster GmbH:true>-");
    }

    // While any site is left, one is the head office: the oldest left takes the place of the one removed.
    @Test
    void removingTheHeadOfficeMakesTheOldestLeftIt() {
        var berlin = id(add(owner, "Muster GmbH", "", "", ""), "Muster GmbH");
        add(owner, "Lager Hamburg", "", "", "");
        add(owner, "Büro München", "", "", "");

        assertThat(mvc.delete()
                        .uri(SITES + "/" + berlin)
                        .with(owner.accessToken())
                        .exchange())
                .hasStatusOk();

        var sites = sites(viewer);
        assertThat(names(sites)).containsExactly("Lager Hamburg", "Büro München");
        assertThat(sites.get(0).get("headOffice").asBoolean()).isTrue();
        assertThat(AuditTrail.actions(superuser, organization))
                .contains("organization.site_removed", "organization.head_office_changed");

        // The last one goes too: none is left, and none is the head office.
        for (var site : sites) {
            mvc.delete()
                    .uri(SITES + "/" + site.get("id").asString())
                    .with(owner.accessToken())
                    .exchange();
        }
        assertThat(sites(viewer)).isEmpty();
    }

    @Test
    void aSiteIsChangedTheChangeLogKeepsItsAddressAndTheAuditLogOnlyTheFields() {
        var berlin = id(add(owner, "Muster GmbH", "Musterstraße 1", "10115", "Berlin"), "Muster GmbH");

        assertThat(put(owner, berlin, "Muster GmbH", "Musterstraße 2", "10117", "Berlin"))
                .hasStatusOk();
        // The same again is no change.
        assertThat(put(owner, berlin, "Muster GmbH", "Musterstraße 2", "10117", "Berlin"))
                .hasStatusOk();

        assertThat(sites(viewer).get(0).get("street").asString()).isEqualTo("Musterstraße 2");
        // The address can be a sole trader's home: the log names the fields, never the address (ADR 0051).
        assertThat(lastEntry("organization.site_changed"))
                .isEqualTo(json.readTree("{\"old\": null, \"new\": {\"fields\": [\"street\", \"postcode\"]}}"));
        assertThat(superuser.sql("""
                                select field || ':' || before || '>' || after from organization_setting_changes
                                where site_id = ? and action = 'organization.site_changed' order by field""").param(berlin).query(String.class).list())
                .containsExactly("postcode:10115>10117", "street:Musterstraße 1>Musterstraße 2");
        assertThat(AuditTrail.actions(superuser, organization))
                .filteredOn("organization.site_changed"::equals)
                .hasSize(1);
        assertThat(superuser
                        .sql(
                                "select count(*) from audit_log where tenant_id = ? and new_value::text like '%Musterstraße%'")
                        .param(organization)
                        .query(Integer.class)
                        .single())
                .isZero();
    }

    @Test
    void onlyOwnersAndAdminsChangeThem() {
        assertThat(post(viewer, "Muster GmbH", "", "", "")).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(post(fixtures.member(organization, "ACCOUNTANT"), "Muster GmbH", "", "", ""))
                .hasStatus(HttpStatus.FORBIDDEN);
        var berlin = id(add(fixtures.member(organization, "ADMIN"), "Muster GmbH", "", "", ""), "Muster GmbH");

        assertThat(put(viewer, berlin, "Anders", "", "", "")).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(mvc.delete()
                        .uri(SITES + "/" + berlin)
                        .with(viewer.accessToken())
                        .exchange())
                .hasStatus(HttpStatus.FORBIDDEN);
        assertThat(mvc.post()
                        .uri(SITES + "/" + berlin + "/head-office")
                        .with(viewer.accessToken())
                        .exchange())
                .hasStatus(HttpStatus.FORBIDDEN);
    }

    // A name always; a German postcode of five digits, or none.
    @Test
    void keepsTheBounds() {
        assertThat(post(owner, " ", "", "", "")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(post(owner, "Muster GmbH", "", "1011", "")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(post(owner, "x".repeat(201), "", "", "")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(sites(viewer)).isEmpty();
        assertThat(put(owner, UUID.randomUUID(), "Muster GmbH", "", "", "")).hasStatus(HttpStatus.NOT_FOUND);
    }

    // Another organization's site is not there for this one.
    @Test
    void anotherOrganizationsSiteIsNotFound() {
        var other = fixtures.organization();
        var stranger = fixtures.member(other, "OWNER");
        var theirs = id(add(stranger, "Fremd GmbH", "", "", ""), "Fremd GmbH");

        assertThat(mvc.delete()
                        .uri(SITES + "/" + theirs)
                        .with(owner.accessToken())
                        .exchange())
                .hasStatus(HttpStatus.NOT_FOUND);
        assertThat(names(sites(stranger))).containsExactly("Fremd GmbH");
    }

    // One change at a time per organization: a removal waits for one under way, so two removals at once leave a
    // head office, and each reads what the one before left.
    @Test
    void aChangeWaitsForOneUnderWay() throws Exception {
        var berlin = id(add(owner, "Muster GmbH", "", "", ""), "Muster GmbH");
        add(owner, "Lager Hamburg", "", "", "");
        superuser.sql("begin").update();
        superuser
                .sql("select pg_advisory_xact_lock(hashtextextended('sites:' || cast(? as text), 0))")
                .param(organization)
                .query((row, number) -> 0)
                .single();
        var pool = Executors.newSingleThreadExecutor();
        try {
            var removal = pool.submit(() -> mvc.delete()
                    .uri(SITES + "/" + berlin)
                    .with(owner.accessToken())
                    .exchange());
            // Long enough for the removal to go through, were it not held.
            Thread.sleep(500);
            assertThat(removal.isDone()).isFalse();
            superuser.sql("commit").update();
            assertThat(removal.get(30, TimeUnit.SECONDS)).hasStatusOk();
        } finally {
            pool.shutdownNow();
        }

        var sites = sites(viewer);
        assertThat(names(sites)).containsExactly("Lager Hamburg");
        assertThat(sites.get(0).get("headOffice").asBoolean()).isTrue();
    }

    private JsonNode add(Member member, String name, String street, String postcode, String city) {
        var result = post(member, name, street, postcode, city);
        assertThat(result).hasStatusOk();
        return json.readTree(result.getResponse().getContentAsByteArray());
    }

    private MvcTestResult post(Member member, String name, String street, String postcode, String city) {
        return mvc.post()
                .uri(SITES)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body(name, street, postcode, city))
                .with(member.accessToken())
                .exchange();
    }

    private MvcTestResult put(Member member, UUID site, String name, String street, String postcode, String city) {
        return mvc.put()
                .uri(SITES + "/" + site)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body(name, street, postcode, city))
                .with(member.accessToken())
                .exchange();
    }

    private String body(String name, String street, String postcode, String city) {
        return json.createObjectNode()
                .put("name", name)
                .put("street", street)
                .put("postcode", postcode)
                .put("city", city)
                .toString();
    }

    private List<JsonNode> sites(Member member) {
        var list = json.readTree(mvc.get()
                .uri(SITES)
                .with(member.accessToken())
                .exchange()
                .getResponse()
                .getContentAsByteArray());
        var sites = new ArrayList<JsonNode>();
        list.forEach(sites::add);
        return sites;
    }

    private static List<String> names(List<JsonNode> sites) {
        return sites.stream().map(site -> site.get("name").asString()).toList();
    }

    private static UUID id(JsonNode sites, String name) {
        for (var site : sites) {
            if (site.get("name").asString().equals(name)) {
                return UUID.fromString(site.get("id").asString());
            }
        }
        throw new AssertionError("No site " + name);
    }

    private JsonNode lastEntry(String action) {
        return json.readTree(superuser
                .sql("""
                        select jsonb_build_object('old', old_value, 'new', new_value)::text from audit_log
                        where tenant_id = ? and action = ? order by seq desc limit 1""")
                .params(organization, action)
                .query(String.class)
                .single());
    }
}
