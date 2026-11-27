package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import java.io.IOException;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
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

/** What the line under each document in the inbox reads: uploaded documents, the worker as it is built. */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class AnalysisResultsTest {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private AnalysisWorker worker;

    @Autowired
    private JsonMapper json;

    private DocumentFixtures fixtures;
    private Member accountant;
    private Member viewer;

    @BeforeEach
    void fixtures() {
        fixtures = new DocumentFixtures(mvc, superuser);
        // Runs other tests left waiting are not this test's to work.
        superuser.sql("delete from analysis_queue").update();
        var organization = fixtures.organization();
        accountant = fixtures.member(organization, "ACCOUNTANT");
        viewer = fixtures.member(organization, "VIEWER");
    }

    @Test
    void saysForEachDocumentWhatTheAnalysisMadeOfIt() throws IOException {
        var invoice = upload(sample("RE-2026-11-4711_Kaiser_Buerobedarf.pdf"));
        var newsletter = upload(sample("Newsletter_November.pdf"));
        // A PDF without a recorded answer: reading it fails, in a way a person may try again.
        var unread = upload(TestPdfs.withPages(List.of("Rechnung " + UUID.randomUUID())));
        // No PDF that opens: it cannot be analysed, and trying again would not change that.
        var broken = upload(("%PDF-1.7 " + UUID.randomUUID()).getBytes());
        var waiting = results(invoice, newsletter, unread, broken);
        assertThat(waiting.values())
                .allMatch(result -> result.get("state").asString().equals("ANALYSING"));

        worker.work();

        var done = results(invoice, newsletter, unread, broken);
        var invoiceId = superuser
                .sql("select id from invoices where document_id = ?")
                .param(invoice)
                .query(UUID.class)
                .single();
        assertThat(done.get(invoice)).isEqualTo(json.readTree("""
                        {"documentId":"%s","state":"INVOICE","invoiceId":"%s","number":"RE-2026-11-4711",
                         "sender":"Kaiser Bürobedarf GmbH","kind":null,"reason":null,
                         "repeatsGone":null,"repeatsDocumentId":null}""".formatted(invoice, invoiceId)));
        assertThat(done.get(newsletter).get("state").asString()).isEqualTo("NOT_AN_INVOICE");
        assertThat(done.get(newsletter).get("kind").asString()).isEqualTo("SONSTIGES");
        assertThat(done.get(unread).get("state").asString()).isEqualTo("FAILED");
        assertThat(done.get(broken).get("state").asString()).isEqualTo("CANNOT_BE_ANALYSED");
        assertThat(done.get(broken).get("reason").asString()).isEqualTo("BROKEN");
    }

    // The earlier run stays as it ended (ADR 0039); the line says what the last one is doing.
    @Test
    void aDocumentStartedAgainSaysWhatItsLastRunIsDoing() {
        var unread = upload(TestPdfs.withPages(List.of("Rechnung " + UUID.randomUUID())));
        worker.work();
        assertThat(results(unread).get(unread).get("state").asString()).isEqualTo("FAILED");

        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/analysis/retry", unread)
                        .with(accountant.accessToken()))
                .hasStatus(HttpStatus.NO_CONTENT);

        assertThat(results(unread).get(unread).get("state").asString()).isEqualTo("ANALYSING");
    }

    @Test
    void aFileOfSeveralDocumentsSaysSo() throws IOException {
        var document = upload(sample("RE-2026-11-4711_Kaiser_Buerobedarf.pdf"));
        worker.work();
        // As the gate decides for a file whose answer says it holds several documents.
        superuser.sql("""
                        update analysis_steps set output = '{"result": "SEVERAL_DOCUMENTS"}'
                        where step = 'gate' and run_id = (select id from analysis_runs where document_id = ? and pipeline = 'DOCUMENT')""").param(document).update();
        // Such a run records no invoice; one a person entered would be its invoice (ADR 0049).
        superuser
                .sql("delete from invoices where document_id = ?")
                .param(document)
                .update();

        assertThat(results(document).get(document).get("state").asString()).isEqualTo("SEVERAL_DOCUMENTS");
    }

    // An exact copy in doubt is not analysed (ADR 0039), a document in the trash neither: no line for them.
    @Test
    void aDocumentThatIsNotAnalysedHasNoResult() throws IOException {
        var original = upload(sample("RE-2026-11-4711_Kaiser_Buerobedarf.pdf"));
        var copy = upload(sample("RE-2026-11-4711_Kaiser_Buerobedarf.pdf"));
        var discarded = upload(sample("Newsletter_November.pdf"));
        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/discard", discarded)
                        .with(accountant.accessToken()))
                .hasStatusOk();

        assertThat(results(original, copy, discarded).keySet()).containsExactly(original);
    }

    // Its invoice is not read while it is in the trash (ADR 0039), and nothing is started again there.
    @Test
    void aDocumentPutInTheTrashAfterItsAnalysisHasNoResultUntilItIsRestored() throws IOException {
        var invoice = upload(sample("RE-2026-11-4711_Kaiser_Buerobedarf.pdf"));
        var unread = upload(TestPdfs.withPages(List.of("Rechnung " + UUID.randomUUID())));
        worker.work();
        for (var document : List.of(invoice, unread)) {
            assertThat(mvc.post()
                            .uri("/api/organizations/current/documents/{id}/discard", document)
                            .with(accountant.accessToken()))
                    .hasStatusOk();
        }

        assertThat(results(invoice, unread)).isEmpty();

        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/restore", invoice)
                        .with(accountant.accessToken()))
                .hasStatusOk();
        assertThat(results(invoice, unread).get(invoice).get("state").asString())
                .isEqualTo("INVOICE");
    }

    // Whether another organization's document exists is none of this one's business.
    @Test
    void anotherOrganizationsDocumentsHaveNoResult() throws IOException {
        var mine = upload(sample("Newsletter_November.pdf"));
        var stranger = fixtures.member(fixtures.organization(), "OWNER");

        assertThat(read(mvc.get()
                        .uri("/api/organizations/current/documents/analysis?documentId={id}", mine)
                        .with(stranger.accessToken())))
                .isEmpty();
    }

    @Test
    void asksForNoMoreThanAPageOfDocuments() {
        var many = IntStream.range(0, 101)
                .mapToObj(each -> "documentId=" + UUID.randomUUID())
                .collect(Collectors.joining("&"));

        assertThat(mvc.get()
                        .uri("/api/organizations/current/documents/analysis?" + many)
                        .with(viewer.accessToken()))
                .hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(mvc.get()
                        .uri("/api/organizations/current/documents/analysis")
                        .with(viewer.accessToken()))
                .hasStatus(HttpStatus.BAD_REQUEST);
    }

    private Map<UUID, JsonNode> results(UUID... documents) {
        var query = Arrays.stream(documents)
                .map(document -> "documentId=" + document)
                .collect(Collectors.joining("&"));
        var results = new LinkedHashMap<UUID, JsonNode>();
        read(mvc.get()
                        .uri("/api/organizations/current/documents/analysis?" + query)
                        .with(viewer.accessToken()))
                .forEach(result ->
                        results.put(UUID.fromString(result.get("documentId").asString()), result));
        return results;
    }

    private JsonNode read(MockMvcTester.MockMvcRequestBuilder request) {
        MvcTestResult result = request.exchange();
        assertThat(result).hasStatusOk();
        return json.readTree(result.getResponse().getContentAsByteArray());
    }

    private UUID upload(byte[] file) {
        return fixtures.upload(accountant, "beleg.pdf", file);
    }

    private static byte[] sample(String name) throws IOException {
        return new ClassPathResource("analysis/samples/" + name).getContentAsByteArray();
    }
}
