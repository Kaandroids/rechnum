package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;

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
import java.util.UUID;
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
import org.springframework.test.web.servlet.request.RequestPostProcessor;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class DocumentUploadIntegrationTest {

    private static final byte[] INVOICE = "%PDF-1.7 Rechnung RE-2026-11-4711".getBytes(StandardCharsets.US_ASCII);

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private Storage storage;

    @Autowired
    private RechnumProperties properties;

    @Autowired
    private RateLimiter rateLimiter;

    @Test
    void anAccountantUploadsAPdfThatIsStoredRecordedAndInTheAuditLog() {
        var accountant = member(organization(), "ACCOUNTANT");

        var result = upload(accountant, "RE-2026-11-4711.pdf", INVOICE);

        assertThat(result).hasStatus(HttpStatus.CREATED);
        assertThat(result).bodyJson().extractingPath("$.fileName").isEqualTo("RE-2026-11-4711.pdf");
        assertThat(result).bodyJson().extractingPath("$.size").isEqualTo(INVOICE.length);
        assertThat(result).bodyJson().extractingPath("$.state").isEqualTo("RECEIVED");
        var id = idOf(result);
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
    void theSameFileAgainIsTakenInAsAPossibleDuplicateOfTheFirst() {
        var accountant = member(organization(), "ACCOUNTANT");
        var first = idOf(upload(accountant, "RE-2026-11-4711.pdf", INVOICE));

        var again = upload(accountant, "RE-2026-11-4711 (1).pdf", INVOICE);

        assertThat(again).hasStatus(HttpStatus.CREATED);
        assertThat(again).bodyJson().extractingPath("$.state").isEqualTo("NEEDS_ATTENTION");
        assertThat(again).bodyJson().extractingPath("$.duplicateOf").isEqualTo(first.toString());
        assertThat(AuditTrail.entries(superuser, accountant.organizationId()).getLast())
                .contains("\"duplicateOf\": \"" + first + "\"");
    }

    @Test
    void aCopyOfADocumentInTheTrashIsNoDuplicate() {
        var accountant = member(organization(), "ACCOUNTANT");
        var first = idOf(upload(accountant, "RE-2026-11-4711.pdf", INVOICE));
        superuser
                .sql("update documents set discarded_at = now() where id = ?")
                .param(first)
                .update();

        var again = upload(accountant, "RE-2026-11-4711.pdf", INVOICE);

        assertThat(again).bodyJson().extractingPath("$.state").isEqualTo("RECEIVED");
    }

    @Test
    void anotherOrganizationsCopyIsNoDuplicate() {
        upload(member(organization(), "ACCOUNTANT"), "RE-2026-11-4711.pdf", INVOICE);

        var other = upload(member(organization(), "ACCOUNTANT"), "RE-2026-11-4711.pdf", INVOICE);

        assertThat(other).bodyJson().extractingPath("$.state").isEqualTo("RECEIVED");
    }

    @Test
    void twoCopiesUploadedAtOnceDoNotMissEachOther() throws Exception {
        var accountant = member(organization(), "ACCOUNTANT");
        var start = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var uploads = new ArrayList<java.util.concurrent.Future<MvcTestResult>>();
            for (var i = 0; i < 2; i++) {
                uploads.add(executor.submit(() -> {
                    start.await();
                    return upload(accountant, "RE-2026-11-4711.pdf", INVOICE);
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
        var accountant = member(organization(), "ACCOUNTANT");

        var result = mvc.post()
                .uri("/api/organizations/current/documents")
                .multipart()
                .file(new MockMultipartFile(
                        "file", "Rechnung.pdf", "application/pdf", "<html>not a pdf</html>".getBytes()))
                .with(accountant.accessToken())
                .exchange();

        assertThat(result).hasStatus(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        assertThat(documentCount(accountant)).isZero();
        assertThat(storedFiles(accountant)).isZero();
    }

    @Test
    void anEmptyFileIsNoPdf() {
        var accountant = member(organization(), "ACCOUNTANT");

        assertThat(upload(accountant, "RE-2026-11-4711.pdf", new byte[0])).hasStatus(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
    }

    @Test
    void aRefusedFileCostsNoneOfTheLimits() {
        var accountant = member(organization(), "ACCOUNTANT");
        for (var i = 1; i < DocumentRateLimits.UPLOADS_PER_MEMBER.requests(); i++) {
            rateLimiter.consume(
                    DocumentRateLimits.UPLOADS_PER_MEMBER, accountant.userId() + ":" + accountant.organizationId());
        }

        assertThat(upload(accountant, "Foto_Quittung.heic", "not a pdf".getBytes()))
                .hasStatus(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        assertThat(upload(accountant, "RE-2026-11-4711.pdf", INVOICE)).hasStatus(HttpStatus.CREATED);
    }

    @Test
    void answersWithTheTimeAsItIsStored() throws Exception {
        var accountant = member(organization(), "ACCOUNTANT");

        var result = upload(accountant, "RE-2026-11-4711.pdf", INVOICE);

        var stored = superuser
                .sql("select uploaded_at from documents where id = ?")
                .param(idOf(result))
                .query(java.time.OffsetDateTime.class)
                .single()
                .toInstant();
        assertThat(result).bodyJson().extractingPath("$.uploadedAt").isEqualTo(stored.toString());
    }

    @Test
    void aFileOver20MegabytesIsRefused() {
        var accountant = member(organization(), "ACCOUNTANT");
        var tooLarge = Arrays.copyOf(INVOICE, 20 * 1024 * 1024 + 1);

        assertThat(upload(accountant, "Jahresordner_2025.pdf", tooLarge)).hasStatus(HttpStatus.CONTENT_TOO_LARGE);
        assertThat(documentCount(accountant)).isZero();
    }

    @Test
    void aViewerCannotUpload() {
        var viewer = member(organization(), "VIEWER");

        assertThat(upload(viewer, "RE-2026-11-4711.pdf", INVOICE)).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(documentCount(viewer)).isZero();
    }

    @Test
    void uploadsAreLimitedPerPersonInAnOrganization() {
        var accountant = member(organization(), "ACCOUNTANT");
        for (var i = 0; i < DocumentRateLimits.UPLOADS_PER_MEMBER.requests(); i++) {
            rateLimiter.consume(
                    DocumentRateLimits.UPLOADS_PER_MEMBER, accountant.userId() + ":" + accountant.organizationId());
        }

        var result = upload(accountant, "RE-2026-11-4711.pdf", INVOICE);

        assertThat(result).hasStatus(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(result).headers().containsHeader("Retry-After");
        // Another member of the organization still uploads.
        assertThat(upload(member(accountant.organizationId(), "ACCOUNTANT"), "RE.pdf", INVOICE))
                .hasStatus(HttpStatus.CREATED);
    }

    @Test
    void uploadsAreLimitedPerOrganization() {
        var accountant = member(organization(), "ACCOUNTANT");
        rateLimiter.consume(
                DocumentRateLimits.UPLOADS_PER_ORGANIZATION,
                accountant.organizationId().toString(),
                DocumentRateLimits.UPLOADS_PER_ORGANIZATION.requests());

        assertThat(upload(accountant, "RE-2026-11-4711.pdf", INVOICE)).hasStatus(HttpStatus.TOO_MANY_REQUESTS);
    }

    @Test
    void theVolumeOfUploadsIsLimitedPerOrganizationAndDay() {
        var accountant = member(organization(), "ACCOUNTANT");
        rateLimiter.consume(
                DocumentRateLimits.BYTES_PER_ORGANIZATION,
                accountant.organizationId().toString(),
                DocumentRateLimits.BYTES_PER_ORGANIZATION.requests());

        // Larger than what flows back into the day's volume while the test runs.
        var megabyte = Arrays.copyOf(INVOICE, 1024 * 1024);
        assertThat(upload(accountant, "RE-2026-11-4711.pdf", megabyte)).hasStatus(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(documentCount(accountant)).isZero();
    }

    private MvcTestResult upload(Member member, String fileName, byte[] content) {
        return mvc.post()
                .uri("/api/organizations/current/documents")
                .multipart()
                .file(new MockMultipartFile("file", fileName, "application/pdf", content))
                .with(member.accessToken())
                .exchange();
    }

    private static UUID idOf(MvcTestResult result) {
        assertThat(result).hasStatus(HttpStatus.CREATED);
        try {
            return UUID.fromString(
                    result.getResponse().getContentAsString().replaceAll(".*\"id\":\"([^\"]+)\".*", "$1"));
        } catch (java.io.UnsupportedEncodingException e) {
            throw new IllegalStateException(e);
        }
    }

    private int documentCount(Member member) {
        return superuser
                .sql("select count(*) from documents where tenant_id = ?")
                .param(member.organizationId())
                .query(Integer.class)
                .single();
    }

    private long storedFiles(Member member) {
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

    private UUID organization() {
        return superuser
                .sql("insert into organizations (name, type) values ('Muster GmbH', 'COMPANY') returning id")
                .query(UUID.class)
                .single();
    }

    private Member member(UUID organizationId, String role) {
        var email = "member-" + UUID.randomUUID() + "@example.com";
        var userId = superuser
                .sql("insert into users (email, password_hash) values (?, 'unused') returning id")
                .param(email)
                .query(UUID.class)
                .single();
        superuser
                .sql("insert into memberships (tenant_id, user_id, role) values (?, ?, ?)")
                .params(organizationId, userId, role)
                .update();
        return new Member(userId, email, organizationId);
    }

    private record Member(UUID userId, String email, UUID organizationId) {

        RequestPostProcessor accessToken() {
            return jwt().jwt(token -> token.subject(userId.toString())
                    .claim("sid", UUID.randomUUID().toString())
                    .claim("org", organizationId.toString()));
        }
    }
}
