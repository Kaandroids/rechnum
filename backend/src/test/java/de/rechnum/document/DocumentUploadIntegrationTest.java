package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;

import com.google.cloud.storage.BlobId;
import com.google.cloud.storage.Storage;
import de.rechnum.AuditTrail;
import de.rechnum.RechnumProperties;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.ratelimit.RateLimiter;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class DocumentUploadIntegrationTest {

    private static final byte[] INVOICE = "%PDF-1.7 Rechnung RE-2026-11-4711".getBytes(StandardCharsets.US_ASCII);

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    private DocumentFixtures fixtures;

    @org.junit.jupiter.api.BeforeEach
    void fixtures() {
        fixtures = new DocumentFixtures(mvc, superuser);
    }

    @Autowired
    private Storage storage;

    @Autowired
    private RechnumProperties properties;

    @Autowired
    private RateLimiter rateLimiter;

    @Test
    void anAccountantUploadsAPdfThatIsStoredRecordedAndInTheAuditLog() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");

        var result = fixtures.post(accountant, "RE-2026-11-4711.pdf", INVOICE);

        assertThat(result).hasStatus(HttpStatus.CREATED);
        assertThat(result).bodyJson().extractingPath("$.fileName").isEqualTo("RE-2026-11-4711.pdf");
        assertThat(result).bodyJson().extractingPath("$.size").isEqualTo(INVOICE.length);
        assertThat(result).bodyJson().extractingPath("$.state").isEqualTo("RECEIVED");
        var id = DocumentFixtures.idOf(result);
        var row = superuser
                .sql("select file_name, size_bytes, sha256, uploaded_by, state from documents where id = ?")
                .param(id)
                .query()
                .singleRow();
        assertThat(row)
                .containsEntry("file_name", "RE-2026-11-4711.pdf")
                .containsEntry("size_bytes", (long) INVOICE.length)
                .containsEntry("sha256", sha256(INVOICE))
                .containsEntry("uploaded_by", accountant.userId())
                .containsEntry("state", "RECEIVED");
        var stored = storage.get(
                BlobId.of(properties.documents().bucket(), "documents/" + accountant.organizationId() + "/" + id));
        assertThat(stored.getContent()).isEqualTo(INVOICE);
        assertThat(AuditTrail.entries(superuser, accountant.organizationId()))
                .singleElement()
                .asString()
                .startsWith("document.uploaded " + accountant.email() + " - ")
                .contains("\"fileName\": \"RE-2026-11-4711.pdf\"", "\"sha256\": \"" + sha256(INVOICE) + "\"");
    }

    @Test
    void aCommittedUploadLeavesNoTaskSoItsFileIsKept() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");

        var result = fixtures.post(accountant, "RE-2026-11-4711.pdf", INVOICE);

        assertThat(superuser
                        .sql("select count(*) from document_file_tasks where document_id = ?")
                        .param(DocumentFixtures.idOf(result))
                        .query(Integer.class)
                        .single())
                .isZero();
    }

    @Test
    void theSameFileAgainIsTakenInAsAPossibleDuplicateOfTheFirst() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        var first = DocumentFixtures.idOf(fixtures.post(accountant, "RE-2026-11-4711.pdf", INVOICE));

        var again = fixtures.post(accountant, "RE-2026-11-4711 (1).pdf", INVOICE);

        assertThat(again).hasStatus(HttpStatus.CREATED);
        assertThat(again).bodyJson().extractingPath("$.state").isEqualTo("NEEDS_ATTENTION");
        assertThat(again).bodyJson().extractingPath("$.duplicateOf").isEqualTo(first.toString());
        assertThat(AuditTrail.entries(superuser, accountant.organizationId()).getLast())
                .contains("\"duplicateOf\": \"" + first + "\"");
    }

    @Test
    void aCopyOfADocumentInTheTrashIsNoDuplicate() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        var first = DocumentFixtures.idOf(fixtures.post(accountant, "RE-2026-11-4711.pdf", INVOICE));
        superuser
                .sql("update documents set discarded_at = now() where id = ?")
                .param(first)
                .update();

        var again = fixtures.post(accountant, "RE-2026-11-4711.pdf", INVOICE);

        assertThat(again).bodyJson().extractingPath("$.state").isEqualTo("RECEIVED");
    }

    @Test
    void anotherOrganizationsCopyIsNoDuplicate() {
        fixtures.post(fixtures.member(fixtures.organization(), "ACCOUNTANT"), "RE-2026-11-4711.pdf", INVOICE);

        var other =
                fixtures.post(fixtures.member(fixtures.organization(), "ACCOUNTANT"), "RE-2026-11-4711.pdf", INVOICE);

        assertThat(other).bodyJson().extractingPath("$.state").isEqualTo("RECEIVED");
    }

    @Test
    void twoCopiesUploadedAtOnceDoNotMissEachOther() throws Exception {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        var start = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var uploads = new ArrayList<java.util.concurrent.Future<MvcTestResult>>();
            for (var i = 0; i < 2; i++) {
                uploads.add(executor.submit(() -> {
                    start.await();
                    return fixtures.post(accountant, "RE-2026-11-4711.pdf", INVOICE);
                }));
            }
            start.countDown();
            for (var upload : uploads) {
                assertThat(upload.get(30, TimeUnit.SECONDS)).hasStatus(HttpStatus.CREATED);
            }
        }

        assertThat(superuser
                        .sql("select state from documents where tenant_id = ? order by uploaded_at")
                        .param(accountant.organizationId())
                        .query(String.class)
                        .list())
                .containsExactlyInAnyOrder("RECEIVED", "NEEDS_ATTENTION");
    }

    @Test
    void aFileThatIsNoPdfIsRefusedWhateverItsNameOrDeclaredType() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");

        var result = mvc.post()
                .uri("/api/organizations/current/documents")
                .multipart()
                .file(new MockMultipartFile(
                        "file", "Rechnung.pdf", "application/pdf", "<html>not a pdf</html>".getBytes()))
                .with(accountant.accessToken())
                .exchange();

        assertThat(result).hasStatus(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        // Markup, but it does not say it is XML: to its owner it is no XML file.
        assertThat(result).bodyJson().extractingPath("$.reason").isEqualTo("UNSUPPORTED_TYPE");
        assertThat(documentCount(accountant)).isZero();
        assertThat(storedFiles(accountant)).isZero();
    }

    @Test
    void anEInvoiceAsXmlIsTakenInAsWhatItIs() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        var xml = HardenedXmlTest.sample("xrechnung-ubl.xml").getBytes(StandardCharsets.UTF_8);

        var result = fixtures.post(accountant, "xrechnung_123456XX.xml", xml);

        assertThat(result).hasStatus(HttpStatus.CREATED);
        var id = DocumentFixtures.idOf(result);
        assertThat(superuser
                        .sql("select kind from documents where id = ?")
                        .param(id)
                        .query(String.class)
                        .single())
                .isEqualTo("XML");
        var stored = storage.get(
                BlobId.of(properties.documents().bucket(), "documents/" + accountant.organizationId() + "/" + id));
        assertThat(stored.getContent()).isEqualTo(xml);
        assertThat(stored.getContentType()).isEqualTo("application/xml");
        assertThat(AuditTrail.entries(superuser, accountant.organizationId()))
                .singleElement()
                .asString()
                .contains("\"kind\": \"XML\"");
    }

    @Test
    void xmlThatIsNoEInvoiceIsRefusedSayingSo() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        var order = "<?xml version=\"1.0\"?><Order xmlns=\"urn:oasis:names:specification:ubl:schema:xsd:Order-2\"/>";

        var result = fixtures.post(accountant, "bestellung_4471.xml", order.getBytes(StandardCharsets.UTF_8));

        assertThat(result).hasStatus(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        assertThat(result).bodyJson().extractingPath("$.reason").isEqualTo("NOT_AN_INVOICE");
        assertThat(documentCount(accountant)).isZero();
        assertThat(storedFiles(accountant)).isZero();
    }

    @Test
    void anEInvoiceWithADocumentTypeDeclarationIsRefused() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        var xml = "<?xml version=\"1.0\"?><!DOCTYPE Invoice [<!ENTITY x SYSTEM \"file:///etc/passwd\">]>"
                + "<Invoice xmlns=\"urn:oasis:names:specification:ubl:schema:xsd:Invoice-2\">&x;</Invoice>";

        var result = fixtures.post(accountant, "xrechnung.xml", xml.getBytes(StandardCharsets.UTF_8));

        assertThat(result).hasStatus(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        assertThat(documentCount(accountant)).isZero();
    }

    @Test
    void anEmptyFileIsNoPdf() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");

        var result = fixtures.post(accountant, "RE-2026-11-4711.pdf", new byte[0]);

        assertThat(result).hasStatus(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        assertThat(result).bodyJson().extractingPath("$.reason").isEqualTo("UNSUPPORTED_TYPE");
    }

    @Test
    void aRefusedFileCostsNoneOfTheLimits() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        for (var i = 1; i < DocumentRateLimits.UPLOADS_PER_MEMBER.requests(); i++) {
            rateLimiter.consume(
                    DocumentRateLimits.UPLOADS_PER_MEMBER, accountant.userId() + ":" + accountant.organizationId());
        }

        assertThat(fixtures.post(accountant, "Foto_Quittung.heic", "not a pdf".getBytes()))
                .hasStatus(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        assertThat(fixtures.post(accountant, "RE-2026-11-4711.pdf", INVOICE)).hasStatus(HttpStatus.CREATED);
    }

    @Test
    void answersWithTheTimeAsItIsStored() throws Exception {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");

        var result = fixtures.post(accountant, "RE-2026-11-4711.pdf", INVOICE);

        var stored = superuser
                .sql("select uploaded_at from documents where id = ?")
                .param(DocumentFixtures.idOf(result))
                .query(java.time.OffsetDateTime.class)
                .single()
                .toInstant();
        assertThat(result).bodyJson().extractingPath("$.uploadedAt").isEqualTo(stored.toString());
    }

    @Test
    void aFileOver20MegabytesIsRefused() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        var tooLarge = Arrays.copyOf(INVOICE, 20 * 1024 * 1024 + 1);

        assertThat(fixtures.post(accountant, "Jahresordner_2025.pdf", tooLarge))
                .hasStatus(HttpStatus.CONTENT_TOO_LARGE);
        assertThat(documentCount(accountant)).isZero();
    }

    @Test
    void aViewerCannotUpload() {
        var viewer = fixtures.member(fixtures.organization(), "VIEWER");

        assertThat(fixtures.post(viewer, "RE-2026-11-4711.pdf", INVOICE)).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(documentCount(viewer)).isZero();
    }

    @Test
    void uploadsAreLimitedPerPersonInAnOrganization() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        for (var i = 0; i < DocumentRateLimits.UPLOADS_PER_MEMBER.requests(); i++) {
            rateLimiter.consume(
                    DocumentRateLimits.UPLOADS_PER_MEMBER, accountant.userId() + ":" + accountant.organizationId());
        }

        var result = fixtures.post(accountant, "RE-2026-11-4711.pdf", INVOICE);

        assertThat(result).hasStatus(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(result).headers().containsHeader("Retry-After");
        // Another member of the organization still uploads.
        assertThat(fixtures.post(fixtures.member(accountant.organizationId(), "ACCOUNTANT"), "RE.pdf", INVOICE))
                .hasStatus(HttpStatus.CREATED);
    }

    @Test
    void uploadsAreLimitedPerOrganization() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        rateLimiter.consume(
                DocumentRateLimits.UPLOADS_PER_ORGANIZATION,
                accountant.organizationId().toString(),
                DocumentRateLimits.UPLOADS_PER_ORGANIZATION.requests());

        assertThat(fixtures.post(accountant, "RE-2026-11-4711.pdf", INVOICE)).hasStatus(HttpStatus.TOO_MANY_REQUESTS);
    }

    @Test
    void theVolumeOfUploadsIsLimitedPerOrganizationAndDay() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        rateLimiter.consume(
                DocumentRateLimits.BYTES_PER_ORGANIZATION,
                accountant.organizationId().toString(),
                DocumentRateLimits.BYTES_PER_ORGANIZATION.requests());

        // Larger than what flows back into the day's volume while the test runs.
        var megabyte = Arrays.copyOf(INVOICE, 1024 * 1024);
        assertThat(fixtures.post(accountant, "RE-2026-11-4711.pdf", megabyte)).hasStatus(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(documentCount(accountant)).isZero();
    }

    private int documentCount(DocumentFixtures.Member member) {
        return superuser
                .sql("select count(*) from documents where tenant_id = ?")
                .param(member.organizationId())
                .query(Integer.class)
                .single();
    }

    private long storedFiles(DocumentFixtures.Member member) {
        var prefix = "documents/" + member.organizationId() + "/";
        var listed = storage.list(properties.documents().bucket(), Storage.BlobListOption.prefix(prefix));
        var count = 0L;
        for (var ignored : listed.iterateAll()) {
            count++;
        }
        return count;
    }

    private static String sha256(byte[] content) {
        try {
            return java.util.HexFormat.of()
                    .formatHex(
                            java.security.MessageDigest.getInstance("SHA-256").digest(content));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
