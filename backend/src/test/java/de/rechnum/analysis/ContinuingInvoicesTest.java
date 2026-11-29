package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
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
 * A person continues an invoice despite doubts no correction clears (ADR 0061): it counts as having none while its
 * doubts are those confirmed, and its accounts are sought. Through the API, on invoices a real run of the worker made
 * from sample documents.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class ContinuingInvoicesTest {

    // Prints a gross amount that net and tax do not make: the supplier's mistake, which no correction clears.
    private static final String WRONG_SUM = "Kaiser_RE-2026-11-4833_Rechenfehler.pdf";
    private static final String SOUND = "RE-2026-11-4711_Kaiser_Buerobedarf.pdf";
    private static final String NOTE = "Mit Frau Kaiser telefoniert, die Summe steht so auf dem Beleg.";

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
    void aContinuedInvoiceIsToBeCheckedAndItsAccountsAreSought() throws IOException {
        var document = analysed(WRONG_SUM);
        var before = detail(document);
        assertThat(before.get("status").asString()).isEqualTo("ACTION_NEEDED");
        assertThat(before.get("continued").isNull()).isTrue();
        assertThat(runs(document)).isEmpty();

        var continued = body(proceed(document, "{\"note\": \"  " + NOTE + "  \"}"));

        assertThat(continued.get("status").asString()).isEqualTo("ANALYSED");
        assertThat(continued.at("/continued/by/email").asString()).isEqualTo(accountant.email());
        assertThat(continued.at("/continued/at").isString()).isTrue();
        assertThat(continued.at("/continued/note").asString()).isEqualTo(NOTE);
        // Every doubt as it stood, and they stay on the values.
        var confirmed = continued.at("/continued/doubts");
        assertThat(confirmed.isEmpty()).isFalse();
        assertThat(pairs(confirmed)).containsExactlyInAnyOrderElementsOf(doubts(before));
        assertThat(doubts(continued)).isEqualTo(doubts(before));
        assertThat(runs(document)).containsExactly("QUEUED");
        assertThat(continued.get("accountAssignment").asString()).isEqualTo("RUNNING");

        var entry = entry("invoice.continued");
        assertThat(entry.at("/actor").asString()).isEqualTo(accountant.userId().toString());
        assertThat(entry.at("/old_value/status").asString()).isEqualTo("ACTION_NEEDED");
        assertThat(entry.at("/new_value/status").asString()).isEqualTo("ANALYSED");
        assertThat(pairs(entry.at("/new_value/confirmed"))).containsExactlyInAnyOrderElementsOf(doubts(before));
        // The note may name people: the log keeps its hash with the invoice's salt, never the words (ADR 0042).
        assertThat(entry.at("/new_value/noteHash").asString()).matches("[0-9a-f]{64}");
        assertThat(entry.toString()).doesNotContain("Kaiser telefoniert");
    }

    // A correction is judged again as always: a doubt no one confirmed needs action again, and the accounts wait.
    @Test
    void aDoubtACorrectionBringsNeedsActionAgain() throws IOException {
        var document = analysed(WRONG_SUM);
        body(proceed(document, "{\"note\": null}"));
        // A correction that leaves only the confirmed doubts keeps the invoice as continued.
        assertThat(change(document, "{\"values\": {\"amounts.gross\": \"1546.97\"}}"))
                .hasStatusOk();
        assertThat(detail(document).get("status").asString()).isEqualTo("ANALYSED");

        // A VAT id with a wrong check digit.
        assertThat(change(document, "{\"values\": {\"sender.vatId\": \"DE811111112\"}}"))
                .hasStatusOk();

        var changed = detail(document);
        assertThat(changed.get("status").asString()).isEqualTo("ACTION_NEEDED");
        assertThat(changed.get("continued").isNull()).isFalse();
        assertThat(runs(document)).doesNotContain("QUEUED", "RUNNING");
        assertThat(changed.get("accountAssignment").asString()).isEqualTo("WAITING");
    }

    @Test
    void aBlankNoteIsNone() throws IOException {
        var document = analysed(WRONG_SUM);

        var continued = body(proceed(document, "{\"note\": \" \\n \"}"));

        assertThat(continued.at("/continued/note").isNull()).isTrue();
        assertThat(entry("invoice.continued").at("/new_value/noteHash").isNull())
                .isTrue();
    }

    @Test
    void aNoteOfMoreThan500CharactersIsRefused() throws IOException {
        var document = analysed(WRONG_SUM);

        assertThat(proceed(document, "{\"note\": \"" + "a".repeat(501) + "\"}")).hasStatus(HttpStatus.BAD_REQUEST);

        assertThat(detail(document).get("continued").isNull()).isTrue();
        assertThat(body(proceed(document, "{\"note\": \"" + "a".repeat(500) + "\"}"))
                        .at("/continued/note")
                        .asString())
                .hasSize(500);
    }

    @Test
    void aCheckedInvoiceIsNotContinued() throws IOException {
        var document = analysed(WRONG_SUM);
        superuser
                .sql("update invoices set checked_at = now(), checked_by = ? where document_id = ?")
                .params(accountant.userId(), document)
                .update();

        assertThat(proceed(document, "{\"note\": null}")).hasStatus(HttpStatus.CONFLICT);

        assertThat(continued(document)).isFalse();
    }

    @Test
    void anInvoiceWithoutReadingDoubtsIsNotContinued() throws IOException {
        var document = analysed(SOUND);
        assertThat(detail(document).get("values").valueStream())
                .allMatch(value -> value.get("doubts").isEmpty());

        assertThat(proceed(document, "{\"note\": null}")).hasStatus(HttpStatus.UNPROCESSABLE_CONTENT);

        assertThat(continued(document)).isFalse();
    }

    @Test
    void aViewerDoesNotContinue() throws IOException {
        var document = analysed(WRONG_SUM);
        var viewer = fixtures.member(organization, "VIEWER");

        assertThat(mvc.post()
                        .uri("/api/organizations/current/invoices/{id}/continue", invoiceId(document))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"note\": null}")
                        .with(viewer.accessToken()))
                .hasStatus(HttpStatus.FORBIDDEN);

        assertThat(continued(document)).isFalse();
    }

    private UUID analysed(String sample) throws IOException {
        var document = fixtures.upload(
                accountant, sample, new ClassPathResource("analysis/samples/" + sample).getContentAsByteArray());
        worker.work();
        return document;
    }

    private MvcTestResult proceed(UUID document, String body) {
        return mvc.post()
                .uri("/api/organizations/current/invoices/{id}/continue", invoiceId(document))
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .with(accountant.accessToken())
                .exchange();
    }

    private MvcTestResult change(UUID document, String body) {
        return mvc.patch()
                .uri("/api/organizations/current/invoices/{id}/values", invoiceId(document))
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .with(accountant.accessToken())
                .exchange();
    }

    /** Every doubt of the invoice's values, a computed one's too, as "field doubt". */
    private static List<String> doubts(JsonNode invoice) {
        var doubts = new ArrayList<String>();
        for (var group : List.of("values", "computed")) {
            invoice.get(group)
                    .forEach(value -> value.get("doubts")
                            .forEach(doubt -> doubts.add(value.get("field").asString() + " " + doubt.asString())));
        }
        return doubts.stream().sorted().toList();
    }

    private static List<String> pairs(JsonNode confirmed) {
        return confirmed
                .valueStream()
                .map(doubt ->
                        doubt.get("field").asString() + " " + doubt.get("doubt").asString())
                .toList();
    }

    /** The statuses of the document's assignment runs, oldest first. */
    private List<String> runs(UUID document) {
        return superuser.sql("""
                        select status from analysis_runs where document_id = ? and pipeline = 'ACCOUNTS'
                        order by created_at, id""").param(document).query(String.class).list();
    }

    private boolean continued(UUID document) {
        return superuser
                .sql("select continued_at is not null from invoices where document_id = ?")
                .param(document)
                .query(Boolean.class)
                .single();
    }

    private UUID invoiceId(UUID document) {
        return superuser
                .sql("select id from invoices where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
    }

    private JsonNode detail(UUID document) {
        return body(mvc.get()
                .uri("/api/organizations/current/invoices/{id}", invoiceId(document))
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
                        select jsonb_build_object('actor', actor_user_id, 'old_value', old_value,
                                                  'new_value', new_value)::text
                        from audit_log where tenant_id = ? and action = ? order by seq desc limit 1""")
                .params(organization, action)
                .query(String.class)
                .single());
    }
}
