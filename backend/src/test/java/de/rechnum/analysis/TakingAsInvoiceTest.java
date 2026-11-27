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
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * A person takes a document the analysis stopped as an invoice all the same (#348, ADR 0048): through the API, with
 * real runs of the worker on sample documents and the recorded model.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class TakingAsInvoiceTest {

    private static final String NEWSLETTER = "Newsletter_November.pdf";
    private static final String INVOICE = "RE-2026-11-4711_Kaiser_Buerobedarf.pdf";
    private static final String AGAIN = "RE-2026-11-4711_Kaiser_Buerobedarf_neu_gescannt.pdf";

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
    private Member accountant;

    @BeforeEach
    void organization() {
        fixtures = new DocumentFixtures(mvc, superuser);
        // Runs other tests left waiting are not this test's to work.
        superuser.sql("delete from analysis_queue").update();
        organization = fixtures.organization();
        accountant = fixtures.member(organization, "ACCOUNTANT");
    }

    @Test
    void aDocumentTakenForNoInvoiceBecomesOneAndNoLongerAsksForAction() throws IOException {
        var document = analysed(NEWSLETTER);
        assertThat(actionReason(document)).isEqualTo("NOT_AN_INVOICE");

        assertThat(take(document)).hasStatus(HttpStatus.NO_CONTENT);
        // At once, not only once the run is done.
        assertThat(actionReason(document)).isEqualTo("NONE");
        assertThat(result(document).get("state").asString()).isEqualTo("ANALYSING");

        worker.work();

        assertThat(invoices(document)).isOne();
        assertThat(result(document).get("state").asString()).isEqualTo("INVOICE");
        assertThat(actionReason(document)).isEqualTo("NONE");
        var taken = entry(document, "document.taken_as_invoice");
        assertThat(taken.at("/actor").asString()).isEqualTo(accountant.userId().toString());
        assertThat(taken.at("/old_value/stoppedAs").asString()).isEqualTo("NOT_AN_INVOICE");
        assertThat(entry(document, "document.analysed")
                        .at("/new_value/takenAsInvoice")
                        .asBoolean())
                .isTrue();
    }

    @Test
    void anInvoiceTakenForARepeatBecomesOneOfItsOwn() throws IOException {
        analysed(INVOICE);
        var again = analysed(AGAIN);
        assertThat(actionReason(again)).isEqualTo("REPEATS_INVOICE");

        assertThat(take(again)).hasStatus(HttpStatus.NO_CONTENT);
        worker.work();

        assertThat(invoices(again)).isOne();
        assertThat(entry(again, "document.taken_as_invoice")
                        .at("/old_value/stoppedAs")
                        .asString())
                .isEqualTo("REPEATS_INVOICE");
    }

    // The decision is read in every run: analysed again, the document stays an invoice.
    @Test
    void theDecisionHoldsWhenTheDocumentIsAnalysedAgain() throws IOException {
        var document = analysed(NEWSLETTER);
        take(document);
        worker.work();
        superuser
                .sql("update analysis_runs set status = 'FAILED' where document_id = ? and pipeline = 'DOCUMENT'")
                .param(document)
                .update();
        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/analysis/retry", document)
                        .with(accountant.accessToken()))
                .hasStatus(HttpStatus.NO_CONTENT);

        worker.work();

        assertThat(result(document).get("state").asString()).isEqualTo("INVOICE");
        assertThat(actionReason(document)).isEqualTo("NONE");
    }

    // Each decision is on one stop: taken for an invoice, a document is still compared with the others.
    @Test
    void aDecisionOnOneStopDoesNotLetThroughAnother() throws IOException {
        analysed(INVOICE);
        var again = fixtures.upload(
                accountant, AGAIN, new ClassPathResource("analysis/samples/" + AGAIN).getContentAsByteArray());
        superuser.sql("""
                        insert into analysis_takeovers (tenant_id, document_id, stopped_as, taken_by)
                        values (?, ?, 'NOT_AN_INVOICE', ?)""").params(organization, again, accountant.userId()).update();
        worker.work();
        assertThat(actionReason(again)).isEqualTo("REPEATS_INVOICE");

        var newsletter = fixtures.upload(
                accountant,
                NEWSLETTER,
                new ClassPathResource("analysis/samples/" + NEWSLETTER).getContentAsByteArray());
        superuser.sql("""
                        insert into analysis_takeovers (tenant_id, document_id, stopped_as, taken_by)
                        values (?, ?, 'REPEATS_INVOICE', ?)""").params(organization, newsletter, accountant.userId()).update();
        worker.work();
        assertThat(actionReason(newsletter)).isEqualTo("NOT_AN_INVOICE");
    }

    @Test
    void takesOnlyWhatTheAnalysisStoppedAndOnlyOnce() throws IOException {
        assertThat(take(analysed(INVOICE))).hasStatus(HttpStatus.CONFLICT);

        var document = analysed(NEWSLETTER);
        assertThat(take(document)).hasStatus(HttpStatus.NO_CONTENT);
        assertThat(take(document)).hasStatus(HttpStatus.CONFLICT);
        assertThat(AuditTrail.actions(superuser, organization).stream().filter("document.taken_as_invoice"::equals))
                .hasSize(1);
    }

    @Test
    void aDocumentInTheTrashIsNotTaken() throws IOException {
        var document = analysed(NEWSLETTER);
        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/discard", document)
                        .with(accountant.accessToken()))
                .hasStatusOk();

        assertThat(take(document)).hasStatus(HttpStatus.CONFLICT);
        assertThat(superuser
                        .sql("select count(*) from analysis_takeovers where document_id = ?")
                        .param(document)
                        .query(Long.class)
                        .single())
                .isZero();
    }

    @Test
    void onlyMembersWhoMayEditDocumentsTakeThoseOfTheirOwnOrganization() throws IOException {
        var document = analysed(NEWSLETTER);
        var viewer = fixtures.member(organization, "VIEWER");
        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/analysis/take-as-invoice", document)
                        .with(viewer.accessToken()))
                .hasStatus(HttpStatus.FORBIDDEN);
        var stranger = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/analysis/take-as-invoice", document)
                        .with(stranger.accessToken()))
                .hasStatus(HttpStatus.NOT_FOUND);
        assertThat(actionReason(document)).isEqualTo("NOT_AN_INVOICE");
    }

    private UUID analysed(String name) throws IOException {
        var document = fixtures.upload(
                accountant, name, new ClassPathResource("analysis/samples/" + name).getContentAsByteArray());
        worker.work();
        return document;
    }

    private MvcTestResult take(UUID document) {
        return mvc.post()
                .uri("/api/organizations/current/documents/{id}/analysis/take-as-invoice", document)
                .with(accountant.accessToken())
                .exchange();
    }

    private String actionReason(UUID document) {
        return superuser
                .sql("select coalesce(action_reason, 'NONE') from documents where id = ?")
                .param(document)
                .query(String.class)
                .single();
    }

    private long invoices(UUID document) {
        return superuser
                .sql("select count(*) from invoices where document_id = ?")
                .param(document)
                .query(Long.class)
                .single();
    }

    private JsonNode result(UUID document) {
        var answer = mvc.get()
                .uri("/api/organizations/current/documents/analysis?documentId={id}", document)
                .with(accountant.accessToken())
                .exchange();
        assertThat(answer).hasStatusOk();
        return json.readTree(answer.getResponse().getContentAsByteArray()).get(0);
    }

    private JsonNode entry(UUID document, String action) {
        return json.readTree(superuser
                .sql("""
                        select jsonb_build_object('actor', actor_user_id, 'old_value', old_value,
                                                  'new_value', new_value)::text
                        from audit_log where tenant_id = ? and action = ? and target_id = ?
                        order by seq desc limit 1""")
                .params(organization, action, document)
                .query(String.class)
                .single());
    }
}
