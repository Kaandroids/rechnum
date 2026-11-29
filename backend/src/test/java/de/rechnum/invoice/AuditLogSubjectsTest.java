package de.rechnum.invoice;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import de.rechnum.tenancy.RowLevelSecurity;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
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
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * What the audit log's entries about invoices and documents are about, named as they are now (ADR 0059). Here rather
 * than with the log's other tests: the invoices are recorded as the analysis records them, through {@link Invoices}.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class AuditLogSubjectsTest {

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
    private Member owner;

    @BeforeEach
    void fixtures() {
        fixtures = new DocumentFixtures(mvc, superuser);
        organization = fixtures.organization();
        owner = fixtures.member(organization, "OWNER");
    }

    @Test
    void anInvoiceEntryNamesItsSenderNumberFileAndBothIds() {
        var document = upload("kaiser.pdf");
        var invoice = invoice(document, "Kaiser Bürobedarf GmbH", "RE-2026-11-4711");

        var entry = only(read("?area=invoice"));

        assertThat(entry.get("targetId").asString()).isEqualTo(invoice.toString());
        assertThat(about(entry))
                .isEqualTo(Map.of(
                        "invoiceId", invoice.toString(),
                        "documentId", document.toString(),
                        "sender", "Kaiser Bürobedarf GmbH",
                        "number", "RE-2026-11-4711",
                        "fileName", "kaiser.pdf"));
    }

    @Test
    void aDocumentEntryNamesItsFileAndTheInvoiceReadFromIt() {
        var document = upload("kaiser.pdf");
        var invoice = invoice(document, "Kaiser Bürobedarf GmbH", "RE-2026-11-4711");

        var entry = only(read("?area=document"));

        assertThat(entry.get("targetId").asString()).isEqualTo(document.toString());
        assertThat(about(entry))
                .isEqualTo(Map.of(
                        "invoiceId", invoice.toString(),
                        "documentId", document.toString(),
                        "sender", "Kaiser Bürobedarf GmbH",
                        "number", "RE-2026-11-4711",
                        "fileName", "kaiser.pdf"));
    }

    @Test
    void aDocumentWithoutAnInvoiceIsNamedByItsFile() {
        var document = upload("brief.pdf");

        var about = about(only(read("?area=document")));

        var expected = new HashMap<String, Object>();
        expected.put("invoiceId", null);
        expected.put("documentId", document.toString());
        expected.put("sender", null);
        expected.put("number", null);
        expected.put("fileName", "brief.pdf");
        assertThat(about).isEqualTo(expected);
    }

    // It still exists: the trash is where a document waits to be restored or deleted (ADR 0031).
    @Test
    void aDocumentInTheTrashIsStillNamed() {
        var document = upload("kaiser.pdf");
        var invoice = invoice(document, "Kaiser Bürobedarf GmbH", "RE-2026-11-4711");
        discard(document);

        var entries = read("?area=document,invoice");

        assertThat(actions(entries)).containsExactly("document.discarded", "invoice.created", "document.uploaded");
        entries.valueStream().forEach(entry -> {
            assertThat(about(entry).get("invoiceId")).isEqualTo(invoice.toString());
            assertThat(about(entry).get("fileName")).isEqualTo("kaiser.pdf");
        });
    }

    // Its content went with it (GDPR Art. 17, ADR 0042); the entries themselves stay (GoBD).
    @Test
    void aDocumentDeletedForGoodNamesNothingAnyMore() {
        var document = upload("kaiser.pdf");
        invoice(document, "Kaiser Bürobedarf GmbH", "RE-2026-11-4711");
        discard(document);
        assertThat(mvc.delete()
                        .uri("/api/organizations/current/documents/{id}", document)
                        .with(owner.accessToken())
                        .exchange())
                .hasStatus(HttpStatus.NO_CONTENT);

        var entries = read("?area=document,invoice");

        assertThat(actions(entries))
                .containsExactly("document.deleted", "document.discarded", "invoice.created", "document.uploaded");
        entries.valueStream()
                .forEach(entry -> assertThat(entry.get("about").isNull()).isTrue());
    }

    @Test
    void anEntryAboutAMemberOrTheOrganizationNamesNoInvoice() {
        var viewer = fixtures.member(organization, "VIEWER");
        assertThat(mvc.put()
                        .uri("/api/organizations/current/members/{userId}/role", viewer.userId())
                        .with(owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"role": "ACCOUNTANT"}""")
                        .exchange())
                .hasStatus(HttpStatus.OK);
        assertThat(mvc.post()
                        .uri("/api/organizations/current/audit-log/export")
                        .with(owner.accessToken())
                        .exchange())
                .hasStatus(HttpStatus.OK);

        var entries = read("");

        assertThat(actions(entries)).containsExactly("audit_log.exported", "member.role_changed");
        entries.valueStream().forEach(entry -> {
            assertThat(entry.has("about")).isTrue();
            assertThat(entry.get("about").isNull()).isTrue();
        });
    }

    private JsonNode read(String query) {
        var result = mvc.get()
                .uri("/api/organizations/current/audit-log" + query)
                .with(owner.accessToken())
                .exchange();
        assertThat(result).hasStatus(HttpStatus.OK);
        return json.readTree(result.getResponse().getContentAsByteArray()).get("entries");
    }

    private static JsonNode only(JsonNode entries) {
        assertThat(entries.size()).isEqualTo(1);
        return entries.get(0);
    }

    private static List<String> actions(JsonNode entries) {
        return entries.valueStream()
                .map(entry -> entry.get("action").asString())
                .toList();
    }

    private Map<String, Object> about(JsonNode entry) {
        assertThat(entry.get("about").isObject()).isTrue();
        return json.convertValue(
                entry.get("about"), json.getTypeFactory().constructMapType(Map.class, String.class, Object.class));
    }

    private UUID upload(String fileName) {
        var document = fixtures.upload(owner, fileName, "%PDF-1.7 " + UUID.randomUUID());
        // Its own run is not worked: the file is no real PDF and would fail it.
        superuser.sql("delete from analysis_queue").update();
        return document;
    }

    private void discard(UUID document) {
        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/discard", document)
                        .with(owner.accessToken())
                        .exchange())
                .hasStatus(HttpStatus.OK);
    }

    // As the analysis records one at a run's end (ADR 0042).
    private UUID invoice(UUID document, String sender, String number) {
        var values = List.of(
                new AnalysedInvoice.Value("document.kind", null, "RECHNUNG", 99, List.of(), null),
                new AnalysedInvoice.Value("identity.invoiceNumber", number, number, 97, List.of(), null),
                new AnalysedInvoice.Value("sender.name", sender, sender, 99, List.of(), null));
        return transaction.execute(state -> rowLevelSecurity.inTenant(
                organization,
                () -> invoices.record(new AnalysedInvoice(
                        organization,
                        document,
                        InvoiceStatus.ANALYSED,
                        92,
                        85,
                        70,
                        null,
                        values,
                        List.of(),
                        null,
                        List.of(),
                        List.of()))));
    }
}
