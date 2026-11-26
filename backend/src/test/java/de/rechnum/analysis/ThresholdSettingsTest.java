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
 * An organization sets the thresholds its invoices are judged by (#386, ADR 0041): through its settings, every member
 * reading them, owners and admins changing them, for invoices analysed afterwards.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class ThresholdSettingsTest {

    private static final String SETTINGS = "/api/organizations/current/settings/thresholds";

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
    private Member owner;
    private Member viewer;

    @BeforeEach
    void organization() {
        fixtures = new DocumentFixtures(mvc, superuser);
        // Runs other tests left waiting are not this test's to work.
        superuser.sql("delete from analysis_queue").update();
        organization = fixtures.organization();
        owner = fixtures.member(organization, "OWNER");
        viewer = fixtures.member(organization, "VIEWER");
    }

    @Test
    void everyMemberReadsRechnumsDefaultsUntilTheOrganizationSetsItsOwn() {
        var thresholds = read(viewer);

        assertThat(thresholds.get("average").asInt()).isEqualTo(85);
        assertThat(thresholds.get("minimum").asInt()).isEqualTo(70);
        assertThat(thresholds.get("defaultAverage").asInt()).isEqualTo(85);
        assertThat(thresholds.get("defaultMinimum").asInt()).isEqualTo(70);
        assertThat(thresholds.get("changedBy").isNull()).isTrue();
    }

    @Test
    void anOwnerSetsThemSaysWhoDidAndTheAuditLogKeepsBothValues() {
        assertThat(change(owner, 90, 75)).hasStatusOk();

        var thresholds = read(viewer);
        assertThat(thresholds.get("average").asInt()).isEqualTo(90);
        assertThat(thresholds.get("minimum").asInt()).isEqualTo(75);
        // No name on the account: named by its address, as a member.
        assertThat(thresholds.at("/changedBy/email").asString()).isEqualTo(owner.email());
        assertThat(thresholds.get("changedAt").isString()).isTrue();
        var entry = json.readTree(
                superuser.sql("""
                        select jsonb_build_object('old', old_value, 'new', new_value, 'role', actor_role)::text
                        from audit_log where tenant_id = ? and action = 'analysis.thresholds_changed'""").param(organization).query(String.class).single());
        assertThat(entry.get("old")).isEqualTo(json.readTree("{\"average\": 85, \"minimum\": 70}"));
        assertThat(entry.get("new")).isEqualTo(json.readTree("{\"average\": 90, \"minimum\": 75}"));
        assertThat(entry.get("role").asString()).isEqualTo("OWNER");

        // The same again is no change: nothing more in the log.
        assertThat(change(owner, 90, 75)).hasStatusOk();
        assertThat(AuditTrail.actions(superuser, organization))
                .filteredOn("analysis.thresholds_changed"::equals)
                .hasSize(1);
    }

    @Test
    void onlyOwnersAndAdminsChangeThem() {
        assertThat(change(viewer, 90, 75)).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(change(fixtures.member(organization, "ACCOUNTANT"), 90, 75)).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(change(fixtures.member(organization, "ADMIN"), 90, 75)).hasStatusOk();
    }

    // Whole percentages from 1 to 100; the minimum never above the average, as the page says.
    @Test
    void keepsTheBounds() {
        assertThat(change(owner, 80, 81)).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(change(owner, 0, 0)).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(change(owner, 101, 70)).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(read(viewer).get("average").asInt()).isEqualTo(85);
        // As high as the average is allowed.
        assertThat(change(owner, 80, 80)).hasStatusOk();
    }

    // A change counts for invoices analysed afterwards, judged by it; one analysed before keeps its own.
    @Test
    void anInvoiceAnalysedAfterwardsIsJudgedByTheNewThresholds() throws IOException {
        var before = analysed("Kaiser_RE-2026-11-4820_Skonto.pdf");
        assertThat(change(owner, 99, 98)).hasStatusOk();
        var after = analysed("Kaiser_RE-2026-11-4833_Rechenfehler.pdf");

        assertThat(thresholdsOf(before)).isEqualTo("85 70");
        assertThat(thresholdsOf(after)).isEqualTo("99 98");
    }

    // Two changes at once: the later waits for the earlier, and its audit entry's values before are the earlier's
    // values after, so the log tells every value that held (GoBD).
    @Test
    void aChangeWaitsForOneUnderWayAndRecordsWhatItLeft() throws Exception {
        assertThat(change(owner, 90, 80)).hasStatusOk();
        superuser.sql("begin").update();
        superuser
                .sql("select 1 from analysis_thresholds where tenant_id = ? for update")
                .param(organization)
                .query(Integer.class)
                .single();
        var pool = java.util.concurrent.Executors.newSingleThreadExecutor();
        try {
            var later = pool.submit(() -> change(owner, 70, 60));
            // Long enough for the later change to read and write, were it not held.
            Thread.sleep(500);
            assertThat(later.isDone()).isFalse();
            superuser
                    .sql("update analysis_thresholds set average = 80, minimum = 60 where tenant_id = ?")
                    .param(organization)
                    .update();
            superuser.sql("commit").update();
            assertThat(later.get(30, java.util.concurrent.TimeUnit.SECONDS)).hasStatusOk();
        } finally {
            pool.shutdownNow();
        }

        var last = json.readTree(
                superuser.sql("""
                        select old_value::text from audit_log
                        where tenant_id = ? and action = 'analysis.thresholds_changed'
                        order by id desc limit 1""").param(organization).query(String.class).single());
        assertThat(last).isEqualTo(json.readTree("{\"average\": 80, \"minimum\": 60}"));
    }

    private UUID analysed(String sample) throws IOException {
        var document = fixtures.upload(
                owner, sample, new ClassPathResource("analysis/samples/" + sample).getContentAsByteArray());
        worker.work();
        return document;
    }

    private String thresholdsOf(UUID document) {
        return superuser
                .sql("select average_threshold || ' ' || minimum_threshold from invoices where document_id = ?")
                .param(document)
                .query(String.class)
                .single();
    }

    private JsonNode read(Member member) {
        return json.readTree(mvc.get()
                .uri(SETTINGS)
                .with(member.accessToken())
                .exchange()
                .getResponse()
                .getContentAsByteArray());
    }

    private MvcTestResult change(Member member, int average, int minimum) {
        return mvc.put()
                .uri(SETTINGS)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"average\": " + average + ", \"minimum\": " + minimum + "}")
                .with(member.accessToken())
                .exchange();
    }
}
