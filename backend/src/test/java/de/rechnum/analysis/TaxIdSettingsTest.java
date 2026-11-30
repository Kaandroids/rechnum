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

/** An organization keeps its tax ids in its settings (#442): every member reads them, owners and admins set them. */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class TaxIdSettingsTest {

    private static final String TAX_IDS = "/api/organizations/current/settings/tax-ids";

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
    void noneUntilTheOrganizationSetsThem() {
        var ids = read(viewer);

        assertThat(ids.get("vatId").isNull()).isTrue();
        assertThat(ids.get("taxNumber").isNull()).isTrue();
        assertThat(ids.get("smallBusiness").isBoolean()).isTrue();
        assertThat(ids.get("smallBusiness").booleanValue()).isFalse();

        // None set and none to set, not a small business as it is not: no change, so no row and no entry.
        assertThat(change(owner, "", null)).hasStatusOk();
        assertThat(change(owner, "", null, false)).hasStatusOk();
        assertThat(superuser
                        .sql("select count(*) from organization_tax_ids where tenant_id = ?")
                        .param(organization)
                        .query(Integer.class)
                        .single())
                .isZero();
        assertThat(AuditTrail.actions(superuser, organization)).doesNotContain("organization.tax_ids_changed");
    }

    // The VAT id as the analysis writes one; the tax number as the organization prints it.
    @Test
    void anOwnerSetsThemTheChangeLogKeepsTheValuesAndTheAuditLogOnlyTheFields() {
        assertThat(change(owner, "de 123 456 788", " 37/123/45678 ")).hasStatusOk();

        var ids = read(viewer);
        assertThat(ids.get("vatId").asString()).isEqualTo("DE123456788");
        assertThat(ids.get("taxNumber").asString()).isEqualTo("37/123/45678");
        // A sole trader's own tax number may not stay in the log for good (ADR 0051).
        var entry = json.readTree(
                superuser.sql("""
                        select jsonb_build_object('old', old_value, 'new', new_value)::text
                        from audit_log where tenant_id = ? and action = 'organization.tax_ids_changed'""").param(organization).query(String.class).single());
        assertThat(entry.get("old").isNull()).isTrue();
        assertThat(entry.get("new")).isEqualTo(json.readTree("{\"fields\": [\"vatId\", \"taxNumber\"]}"));
        assertThat(superuser.sql("""
                                select field || ':' || coalesce(before, '-') || '>' || after from organization_setting_changes
                                where tenant_id = ? order by field""").param(organization).query(String.class).list())
                .containsExactly("taxNumber:->37/123/45678", "vatId:->DE123456788");
        assertThat(read(viewer).get("smallBusiness").booleanValue()).isFalse();

        // The same again is no change; blank takes one away.
        assertThat(change(owner, "DE123456788", "37/123/45678")).hasStatusOk();
        assertThat(change(owner, "", "37/123/45678")).hasStatusOk();
        assertThat(read(viewer).get("vatId").isNull()).isTrue();
        assertThat(AuditTrail.actions(superuser, organization))
                .filteredOn("organization.tax_ids_changed"::equals)
                .hasSize(2);
    }

    // § 19 UStG (#514): set when given, kept as it stands when left out, as the settings page sends it today.
    @Test
    void anOwnerSaysWhetherTheOrganizationIsASmallBusiness() {
        assertThat(change(owner, null, "37/123/45678", true)).hasStatusOk();
        assertThat(read(viewer).get("smallBusiness").booleanValue()).isTrue();

        assertThat(change(owner, "DE123456788", "37/123/45678")).hasStatusOk();
        var ids = read(viewer);
        assertThat(ids.get("smallBusiness").booleanValue()).isTrue();
        assertThat(ids.get("vatId").asString()).isEqualTo("DE123456788");

        // An explicit null is the same as leaving it out.
        assertThat(send(
                        owner,
                        json.createObjectNode()
                                .put("vatId", "DE123456788")
                                .put("taxNumber", "37/123/45678")
                                .putNull("smallBusiness")))
                .hasStatusOk();
        assertThat(read(viewer).get("smallBusiness").booleanValue()).isTrue();

        // The same again is no change; false takes it back.
        assertThat(change(owner, "DE123456788", "37/123/45678", true)).hasStatusOk();
        assertThat(change(owner, "DE123456788", "37/123/45678", false)).hasStatusOk();
        assertThat(read(viewer).get("smallBusiness").booleanValue()).isFalse();
        assertThat(superuser.sql("""
                                select coalesce(before, '-') || '>' || after from organization_setting_changes
                                where tenant_id = ? and field = 'smallBusiness' order by id""").param(organization).query(String.class).list())
                .containsExactly("false>true", "true>false");
        // The audit entry names the field, as for the tax ids.
        var news = superuser.sql("""
                        select new_value::text from audit_log
                        where tenant_id = ? and action = 'organization.tax_ids_changed'""").param(organization).query(String.class).list();
        assertThat(news).hasSize(3);
        assertThat(news.stream().map(json::readTree)).contains(json.readTree("{\"fields\": [\"smallBusiness\"]}"));
    }

    @Test
    void onlyOwnersAndAdminsSetThem() {
        assertThat(change(viewer, "DE123456788", null)).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(change(fixtures.member(organization, "ACCOUNTANT"), "DE123456788", null))
                .hasStatus(HttpStatus.FORBIDDEN);
        assertThat(change(fixtures.member(organization, "ADMIN"), "DE123456788", null))
                .hasStatusOk();
    }

    // A German organization's: DE with a fitting check digit; a tax number with the digits of a German one.
    @Test
    void takesOnlyGermanOnes() {
        assertThat(change(owner, "DE123456789", null)).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(change(owner, "ATU12345678", null)).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(change(owner, null, "12345")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(read(viewer).get("vatId").isNull()).isTrue();
        assertThat(change(owner, null, "2893081508152")).hasStatusOk();
    }

    // One change at a time per organization: a change waits for one under way and reads what it left.
    @Test
    void aChangeWaitsForOneUnderWay() throws Exception {
        superuser.sql("begin").update();
        superuser
                .sql("select pg_advisory_xact_lock(hashtextextended('tax-ids:' || cast(? as text), 0))")
                .param(organization)
                .query((row, number) -> 0)
                .single();
        var pool = java.util.concurrent.Executors.newSingleThreadExecutor();
        try {
            var later = pool.submit(() -> change(owner, "DE123456788", null));
            // Long enough for the change to go through, were it not held.
            Thread.sleep(500);
            assertThat(later.isDone()).isFalse();
            superuser.sql("commit").update();
            assertThat(later.get(30, java.util.concurrent.TimeUnit.SECONDS)).hasStatusOk();
        } finally {
            pool.shutdownNow();
        }
        assertThat(read(viewer).get("vatId").asString()).isEqualTo("DE123456788");
    }

    private JsonNode read(Member member) {
        return json.readTree(mvc.get()
                .uri(TAX_IDS)
                .with(member.accessToken())
                .exchange()
                .getResponse()
                .getContentAsByteArray());
    }

    private MvcTestResult change(Member member, String vatId, String taxNumber) {
        return change(member, vatId, taxNumber, null);
    }

    private MvcTestResult change(Member member, String vatId, String taxNumber, Boolean smallBusiness) {
        var body = json.createObjectNode().put("vatId", vatId).put("taxNumber", taxNumber);
        if (smallBusiness != null) {
            body.put("smallBusiness", smallBusiness);
        }
        return send(member, body);
    }

    private MvcTestResult send(Member member, tools.jackson.databind.node.ObjectNode body) {
        return mvc.put()
                .uri(TAX_IDS)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body.toString())
                .with(member.accessToken())
                .exchange();
    }
}
