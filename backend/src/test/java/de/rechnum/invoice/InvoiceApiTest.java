package de.rechnum.invoice;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import de.rechnum.tenancy.RowLevelSecurity;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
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
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The invoices as the screens read them. The invoices are written as the analysis writes them, through
 * {@link Invoices}, for documents uploaded as people upload them; what the analysis itself records is
 * InvoiceFromAnalysisTest's.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class InvoiceApiTest {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private Invoices invoices;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private RowLevelSecurity rowLevelSecurity;

    @Autowired
    private JsonMapper json;

    private DocumentFixtures fixtures;
    private UUID organization;
    private Member viewer;

    @BeforeEach
    void fixtures() {
        fixtures = new DocumentFixtures(mvc, superuser);
        // Runs other tests left waiting are not this test's to work.
        superuser.sql("delete from analysis_queue").update();
        organization = fixtures.organization();
        viewer = fixtures.member(organization, "VIEWER");
    }

    @Test
    void listsTheInvoicesNewestFirstWithWhatARowShows() {
        var older = invoice("Kaiser Bürobedarf GmbH", "RE-2026-11-4711", InvoiceStatus.ANALYSED);
        var newer = invoice("Elektro Schulz e. K.", "1142", InvoiceStatus.ACTION_NEEDED);

        var page = read(mvc.get().uri("/api/organizations/current/invoices").with(viewer.accessToken()));

        assertThat(ids(page)).containsExactly(newer.toString(), older.toString());
        var row = page.at("/invoices/1");
        assertThat(row.get("sender").asString()).isEqualTo("Kaiser Bürobedarf GmbH");
        assertThat(row.get("number").asString()).isEqualTo("RE-2026-11-4711");
        assertThat(row.get("kind").asString()).isEqualTo("RECHNUNG");
        assertThat(row.get("invoiceDate").asString()).isEqualTo("2026-11-16");
        assertThat(row.get("status").asString()).isEqualTo("ANALYSED");
        assertThat(row.get("documentId").asString()).isEqualTo(documentOf(older).toString());
        assertThat(page.get("nextDocumentId").isNull()).isTrue();
    }

    @Test
    void theViewOfActionNeededHoldsOnlyThoseAndTheCountsSaySo() {
        invoice("Kaiser Bürobedarf GmbH", "RE-1", InvoiceStatus.ANALYSED);
        var doubtful = invoice("Elektro Schulz e. K.", "1142", InvoiceStatus.ACTION_NEEDED);

        var page = read(mvc.get()
                .uri("/api/organizations/current/invoices?view=ACTION_NEEDED")
                .with(viewer.accessToken()));

        assertThat(ids(page)).containsExactly(doubtful.toString());
        assertThat(views(read(mvc.get()
                        .uri("/api/organizations/current/invoices/counts")
                        .with(viewer.accessToken()))))
                .isEqualTo("2 1");
    }

    // The invoice leaves the list with its document and comes back with it (ADR 0039).
    @Test
    void anInvoiceWhoseDocumentIsInTheTrashIsNeitherListedNorRead() {
        var kept = invoice("Kaiser Bürobedarf GmbH", "RE-1", InvoiceStatus.ANALYSED);
        var discarded = invoice("Elektro Schulz e. K.", "1142", InvoiceStatus.ACTION_NEEDED);
        var accountant = fixtures.member(organization, "ACCOUNTANT");
        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/discard", documentOf(discarded))
                        .with(accountant.accessToken()))
                .hasStatusOk();

        assertThat(ids(read(mvc.get().uri("/api/organizations/current/invoices").with(viewer.accessToken()))))
                .containsExactly(kept.toString());
        assertThat(views(read(mvc.get()
                        .uri("/api/organizations/current/invoices/counts")
                        .with(viewer.accessToken()))))
                .isEqualTo("1 0");
        assertThat(mvc.get()
                        .uri("/api/organizations/current/invoices/{id}", discarded)
                        .with(viewer.accessToken()))
                .hasStatus(HttpStatus.NOT_FOUND);

        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/restore", documentOf(discarded))
                        .with(accountant.accessToken()))
                .hasStatusOk();
        assertThat(ids(read(mvc.get().uri("/api/organizations/current/invoices").with(viewer.accessToken()))))
                .containsExactly(discarded.toString(), kept.toString());
    }

    // What the line under a document names, for other modules: never an invoice whose document is in the trash.
    @Test
    void theInvoicesOfDocumentsLeaveOutThoseInTheTrash() {
        var kept = invoice("Kaiser Bürobedarf GmbH", "RE-1", InvoiceStatus.ANALYSED);
        var discarded = invoice("Elektro Schulz e. K.", "1142", InvoiceStatus.ANALYSED);
        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/discard", documentOf(discarded))
                        .with(fixtures.member(organization, "ACCOUNTANT").accessToken()))
                .hasStatusOk();

        var found = transaction.execute(state -> rowLevelSecurity.inTenant(
                organization,
                () -> invoices.ofDocuments(organization, List.of(documentOf(kept), documentOf(discarded)))));

        assertThat(found).containsOnlyKeys(documentOf(kept));
        assertThat(found.get(documentOf(kept)))
                .isEqualTo(new Invoices.OfDocument(kept, "RE-1", "Kaiser Bürobedarf GmbH"));
    }

    @Test
    void readsAnInvoiceWithEveryValueAndItsEvidence() {
        var id = invoice("Kaiser Bürobedarf GmbH", "RE-2026-11-4711", InvoiceStatus.ACTION_NEEDED);

        var invoice = read(
                mvc.get().uri("/api/organizations/current/invoices/{id}", id).with(viewer.accessToken()));

        assertThat(invoice.get("status").asString()).isEqualTo("ACTION_NEEDED");
        assertThat(invoice.get("fileName").asString()).isEqualTo("rechnung.pdf");
        assertThat(invoice.get("averageConfidence").asInt()).isEqualTo(92);
        assertThat(invoice.get("averageThreshold").asInt()).isEqualTo(85);
        assertThat(invoice.get("minimumThreshold").asInt()).isEqualTo(70);
        assertThat(invoice.get("service"))
                .isEqualTo(json.readTree(
                        "{\"date\":null,\"from\":\"2026-11-02\",\"to\":\"2026-11-13\",\"rule\":\"PERIOD\"}"));
        var values = new LinkedHashMap<String, JsonNode>();
        invoice.get("values").forEach(value -> values.put(value.get("field").asString(), value));
        assertThat(values.keySet())
                .containsExactly(
                        "document.kind",
                        "identity.invoiceDate",
                        "identity.invoiceNumber",
                        "sender.name",
                        "sender.vatId");
        assertThat(values.get("identity.invoiceDate")).isEqualTo(json.readTree("""
                        {"field":"identity.invoiceDate","printed":"16.11.2026","value":"2026-11-16","confidence":98,
                         "doubts":[],"stops":[],"place":{"page":1,"x":0.5,"y":0.2,"width":0.1,"height":0.01}}"""));
        assertThat(values.get("sender.vatId")).isEqualTo(json.readTree("""
                        {"field":"sender.vatId","printed":"DE811111114","value":"DE811111114","confidence":60,
                         "doubts":["LOW_CONFIDENCE","VAT_ID_CHECK_DIGIT"],"stops":[],"place":null}"""));
        // Not printed as a value: the model's answer, and no place.
        assertThat(values.get("document.kind").get("printed").isNull()).isTrue();
        assertThat(values.get("document.kind").get("value").asString()).isEqualTo("RECHNUNG");
    }

    @Test
    void searchesTheSenderAndTheNumberInAnyCaseWithTheTermInTheBody() {
        var kaiser = invoice("Kaiser Bürobedarf GmbH", "RE-2026-11-4711", InvoiceStatus.ANALYSED);
        var schulz = invoice("Elektro Schulz e. K.", "1142", InvoiceStatus.ACTION_NEEDED);
        invoice("Fachverlag Weber KG", "RE-88213", InvoiceStatus.ANALYSED);

        assertThat(ids(search("{\"query\":\"kaiser\"}"))).containsExactly(kaiser.toString());
        assertThat(ids(search("{\"query\":\"114\"}"))).containsExactly(schulz.toString());
        assertThat(ids(search("{\"query\":\"re-2026\"}"))).containsExactly(kaiser.toString());
        assertThat(ids(search("{\"query\":\"e\",\"view\":\"ACTION_NEEDED\"}"))).containsExactly(schulz.toString());
        // A % or _ is searched for as itself, not as "anything".
        assertThat(ids(search("{\"query\":\"%\"}"))).isEmpty();
        assertThat(ids(search("{\"query\":\"RE_2026\"}"))).isEmpty();
        assertThat(views(read(mvc.post()
                        .uri("/api/organizations/current/invoices/search/counts")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"query\":\"re-\"}")
                        .with(viewer.accessToken()))))
                .isEqualTo("2 0");
    }

    @Test
    void pagesGoOnWhereThePageBeforeEnded() {
        var first = invoice("A GmbH", "1", InvoiceStatus.ANALYSED);
        var second = invoice("B GmbH", "2", InvoiceStatus.ANALYSED);
        var third = invoice("C GmbH", "3", InvoiceStatus.ANALYSED);

        var page =
                read(mvc.get().uri("/api/organizations/current/invoices?size=2").with(viewer.accessToken()));
        assertThat(ids(page)).containsExactly(third.toString(), second.toString());
        var rest = read(mvc.get()
                .uri(
                        "/api/organizations/current/invoices?size=2&beforeArrivedAt={at}&beforeDocumentId={id}",
                        page.get("nextArrivedAt").asString(),
                        page.get("nextDocumentId").asString())
                .with(viewer.accessToken()));

        assertThat(ids(rest)).containsExactly(first.toString());
        assertThat(rest.get("nextDocumentId").isNull()).isTrue();
        // Spring's own validation of the parameters answers 400; a class marked @Validated would answer 500.
        assertThat(mvc.get().uri("/api/organizations/current/invoices?size=0").with(viewer.accessToken()))
                .hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(mvc.get()
                        .uri("/api/organizations/current/invoices?beforeDocumentId={id}", documentOf(first))
                        .with(viewer.accessToken()))
                .hasStatus(HttpStatus.BAD_REQUEST);
    }

    // Whether another organization's invoice exists is none of this one's business.
    @Test
    void anotherOrganizationsInvoicesAreNeitherListedNorRead() {
        var mine = invoice("Kaiser Bürobedarf GmbH", "RE-1", InvoiceStatus.ANALYSED);
        var other = fixtures.organization();
        var stranger = fixtures.member(other, "OWNER");

        assertThat(ids(read(mvc.get().uri("/api/organizations/current/invoices").with(stranger.accessToken()))))
                .isEmpty();
        assertThat(mvc.get()
                        .uri("/api/organizations/current/invoices/{id}", mine)
                        .with(stranger.accessToken()))
                .hasStatus(HttpStatus.NOT_FOUND);
        assertThat(views(read(mvc.get()
                        .uri("/api/organizations/current/invoices/counts")
                        .with(stranger.accessToken()))))
                .isEqualTo("0 0");
    }

    // A search pages on as the list does, with the cursor in the body.
    @Test
    void aSearchPagesOnWhereThePageBeforeEnded() {
        var first = invoice("Weber A", "1", InvoiceStatus.ANALYSED);
        invoice("Schulz", "2", InvoiceStatus.ANALYSED);
        var third = invoice("Weber C", "3", InvoiceStatus.ANALYSED);

        var page = search("{\"query\":\"weber\",\"size\":1}");
        assertThat(ids(page)).containsExactly(third.toString());
        var rest = search("{\"query\":\"weber\",\"size\":1,\"beforeArrivedAt\":\""
                + page.get("nextArrivedAt").asString() + "\",\"beforeDocumentId\":\""
                + page.get("nextDocumentId").asString() + "\"}");

        assertThat(ids(rest)).containsExactly(first.toString());
    }

    // The database refuses a zero character in a text: a 400, not a 500.
    @Test
    void aSearchWithAZeroCharacterIsRefusedNotFailed() {
        for (var uri : List.of(
                "/api/organizations/current/invoices/search", "/api/organizations/current/invoices/search/counts")) {
            assertThat(mvc.post()
                            .uri(uri)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"query\":\"a\\u0000b\"}")
                            .with(viewer.accessToken()))
                    .hasStatus(HttpStatus.BAD_REQUEST);
        }
    }

    private JsonNode search(String body) {
        return read(mvc.post()
                .uri("/api/organizations/current/invoices/search")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .with(viewer.accessToken()));
    }

    private JsonNode read(MockMvcTester.MockMvcRequestBuilder request) {
        MvcTestResult result = request.exchange();
        assertThat(result).hasStatusOk();
        return json.readTree(result.getResponse().getContentAsByteArray());
    }

    private static List<String> ids(JsonNode page) {
        return page.get("invoices")
                .valueStream()
                .map(row -> row.get("id").asString())
                .toList();
    }

    private UUID documentOf(UUID invoice) {
        return superuser
                .sql("select document_id from invoices where id = ?")
                .param(invoice)
                .query(UUID.class)
                .single();
    }

    /**
     * An invoice of a document uploaded now, as the analysis records one. The documents are uploaded one after another,
     * so each arrives after the one before.
     */
    private UUID invoice(String sender, String number, InvoiceStatus status) {
        var uploader = fixtures.member(organization, "ACCOUNTANT");
        var document = fixtures.upload(uploader, "rechnung.pdf", "%PDF-1.7 " + UUID.randomUUID());
        // Its own run is not worked: the file is no real PDF and would fail it.
        superuser.sql("delete from analysis_queue").update();
        var values = List.of(
                new AnalysedInvoice.Value("document.kind", null, "RECHNUNG", 99, List.of(), null),
                new AnalysedInvoice.Value("identity.invoiceNumber", number, number, 97, List.of(), null),
                new AnalysedInvoice.Value(
                        "identity.invoiceDate",
                        "16.11.2026",
                        "2026-11-16",
                        98,
                        List.of(),
                        new AnalysedInvoice.Place(1, 0.5, 0.2, 0.1, 0.01)),
                new AnalysedInvoice.Value("sender.name", sender, sender, 99, List.of(), null),
                new AnalysedInvoice.Value(
                        "sender.vatId",
                        "DE811111114",
                        "DE811111114",
                        60,
                        List.of("LOW_CONFIDENCE", "VAT_ID_CHECK_DIGIT"),
                        null));
        var service =
                new AnalysedInvoice.Service(null, LocalDate.of(2026, 11, 2), LocalDate.of(2026, 11, 13), "PERIOD");
        return transaction.execute(state -> rowLevelSecurity.inTenant(
                organization,
                () -> invoices.record(new AnalysedInvoice(
                        organization,
                        document,
                        status,
                        92,
                        85,
                        70,
                        service,
                        values,
                        List.of(),
                        null,
                        List.of(),
                        List.of()))));
    }

    // How many each view holds, as "all actionNeeded".
    private static String views(JsonNode counts) {
        return counts.get("all").asLong() + " " + counts.get("actionNeeded").asLong();
    }
}
