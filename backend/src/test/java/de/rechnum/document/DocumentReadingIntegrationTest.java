package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;

import com.jayway.jsonpath.JsonPath;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.ratelimit.RateLimiter;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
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
class DocumentReadingIntegrationTest {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private RateLimiter rateLimiter;

    @Test
    void eachViewListsItsDocumentsNewestFirstWithWhoUploadedThem() {
        var organization = organization();
        var accountant = member(organization, "ACCOUNTANT", "Lea", "Koch");
        var viewer = member(organization, "VIEWER", null, null);
        var miete = upload(accountant, "Miete_Dezember.pdf", "%PDF- Miete");
        var rechnung = upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        var kopie = upload(accountant, "RE-4711 (1).pdf", "%PDF- RE-4711");
        var newsletter = upload(accountant, "Newsletter.pdf", "%PDF- Newsletter");
        superuser
                .sql("update documents set discarded_at = now() where id = ?")
                .param(newsletter)
                .update();

        var inbox = list(viewer, "INBOX");
        assertThat(inbox).hasStatus(HttpStatus.OK);
        assertThat(inbox)
                .bodyJson()
                .extractingPath("$.documents[*].id")
                .asArray()
                .containsExactly(kopie.toString(), rechnung.toString(), miete.toString());
        assertThat(inbox).bodyJson().extractingPath("$.documents[0].state").isEqualTo("NEEDS_ATTENTION");
        assertThat(inbox)
                .bodyJson()
                .extractingPath("$.documents[0].duplicateOf")
                .isEqualTo(rechnung.toString());
        assertThat(inbox)
                .bodyJson()
                .extractingPath("$.documents[0].uploadedBy.firstName")
                .isEqualTo("Lea");
        assertThat(inbox).bodyJson().extractingPath("$.documents[0].size").isEqualTo(13);
        assertThat(list(viewer, "ATTENTION"))
                .bodyJson()
                .extractingPath("$.documents[*].id")
                .asArray()
                .containsExactly(kopie.toString());
        var trash = list(viewer, "TRASH");
        assertThat(trash)
                .bodyJson()
                .extractingPath("$.documents[*].id")
                .asArray()
                .containsExactly(newsletter.toString());
        assertThat(trash)
                .bodyJson()
                .extractingPath("$.documents[0].discardedAt")
                .isNotNull();

        assertThat(mvc.get()
                        .uri("/api/organizations/current/documents/counts")
                        .with(viewer.accessToken())
                        .exchange())
                .bodyJson()
                .isLenientlyEqualTo("""
                        {"inbox": 3, "attention": 1, "trash": 1}""");
    }

    @Test
    void aLongListComesInPages() {
        var accountant = member(organization(), "ACCOUNTANT", null, null);
        var first = upload(accountant, "1.pdf", "%PDF- 1");
        var second = upload(accountant, "2.pdf", "%PDF- 2");
        var third = upload(accountant, "3.pdf", "%PDF- 3");

        var page = mvc.get()
                .uri("/api/organizations/current/documents?size=2")
                .with(accountant.accessToken())
                .exchange();
        assertThat(page)
                .bodyJson()
                .extractingPath("$.documents[*].id")
                .asArray()
                .containsExactly(third.toString(), second.toString());
        assertThat(page).bodyJson().extractingPath("$.nextId").isEqualTo(second.toString());

        var uploadedAt = superuser
                .sql("select uploaded_at from documents where id = ?")
                .param(second)
                .query(java.time.OffsetDateTime.class)
                .single()
                .toInstant();
        var next = mvc.get()
                .uri(
                        "/api/organizations/current/documents?size=2&beforeUploadedAt={at}&beforeId={id}",
                        uploadedAt,
                        second)
                .with(accountant.accessToken())
                .exchange();
        assertThat(next)
                .bodyJson()
                .extractingPath("$.documents[*].id")
                .asArray()
                .containsExactly(first.toString());
        assertThat(next).bodyJson().extractingPath("$.nextId").isNull();
    }

    @Test
    void documentsUploadedAtTheSameMomentAreNeitherSkippedNorRepeatedAcrossPages() {
        var accountant = member(organization(), "ACCOUNTANT", null, null);
        var ids = new java.util.ArrayList<String>();
        for (var i = 0; i < 3; i++) {
            ids.add(superuser
                    .sql("""
                            insert into documents (tenant_id, file_name, size_bytes, sha256, uploaded_at,
                                retention_ends_at, state)
                            values (?, 'same.pdf', 1, ?, '2026-11-16T10:00:00Z', '2035-12-31T23:00:00Z', 'RECEIVED')
                            returning id""")
                    .params(accountant.organizationId(), "%064d".formatted(i))
                    .query(UUID.class)
                    .single()
                    .toString());
        }

        var seen = new java.util.ArrayList<String>();
        String beforeId = null;
        for (var pages = 0; pages < 3; pages++) {
            var uri = beforeId == null
                    ? "/api/organizations/current/documents?size=1"
                    : "/api/organizations/current/documents?size=1&beforeUploadedAt=2026-11-16T10:00:00Z&beforeId="
                            + beforeId;
            var page = mvc.get().uri(uri).with(accountant.accessToken()).exchange();
            assertThat(page).hasStatus(HttpStatus.OK);
            seen.add(JsonPath.read(body(page), "$.documents[0].id"));
            beforeId = JsonPath.read(body(page), "$.nextId");
        }

        assertThat(seen).containsExactlyInAnyOrderElementsOf(ids);
        assertThat(beforeId).isNull();
    }

    @Test
    void anUploadersEmailIsShownOnlyWhileTheyAreAMemberWithoutAName() {
        var organization = organization();
        var named = member(organization, "ACCOUNTANT", "Lea", "Koch");
        var unnamed = member(organization, "ACCOUNTANT", null, null);
        upload(named, "Lea.pdf", "%PDF- Lea");
        upload(unnamed, "Unnamed.pdf", "%PDF- Unnamed");
        var viewer = member(organization, "VIEWER", null, null);

        var before = list(viewer, "INBOX");
        assertThat(before)
                .bodyJson()
                .extractingPath("$.documents[0].uploadedBy.email")
                .isEqualTo(unnamed.email());
        assertThat(before)
                .bodyJson()
                .extractingPath("$.documents[1].uploadedBy.firstName")
                .isEqualTo("Lea");
        assertThat(before)
                .bodyJson()
                .extractingPath("$.documents[1].uploadedBy.email")
                .isNull();

        superuser
                .sql("delete from memberships where tenant_id = ? and user_id = ?")
                .params(organization, unnamed.userId())
                .update();

        assertThat(list(viewer, "INBOX"))
                .bodyJson()
                .extractingPath("$.documents[0].uploadedBy.email")
                .isNull();
    }

    @Test
    void aDocumentWhoseFileIsMissingFailsInsteadOfDownloadingNothing() {
        var accountant = member(organization(), "ACCOUNTANT", null, null);
        var withoutFile = superuser
                .sql("""
                        insert into documents (tenant_id, file_name, size_bytes, sha256, uploaded_at,
                            retention_ends_at, state)
                        values (?, 'gone.pdf', 10, ?, now(), now() + interval '10 years', 'RECEIVED')
                        returning id""")
                .params(accountant.organizationId(), "0".repeat(64))
                .query(UUID.class)
                .single();

        // Fails before anything is answered: the server then answers 500, not a 200 with no file.
        var result = download(accountant, withoutFile);
        assertThat(result).failure().hasRootCauseInstanceOf(IllegalStateException.class);
    }

    @Test
    void downloadsAreLimitedPerPersonInAnOrganization() {
        var accountant = member(organization(), "ACCOUNTANT", null, null);
        var document = upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        rateLimiter.consume(
                DocumentRateLimits.DOWNLOADS_PER_MEMBER,
                accountant.userId() + ":" + accountant.organizationId(),
                DocumentRateLimits.DOWNLOADS_PER_MEMBER.requests());

        assertThat(download(accountant, document)).hasStatus(HttpStatus.TOO_MANY_REQUESTS);
    }

    @Test
    void halfACursorIsRefused() {
        var accountant = member(organization(), "ACCOUNTANT", null, null);

        assertThat(mvc.get()
                        .uri("/api/organizations/current/documents?beforeId={id}", UUID.randomUUID())
                        .with(accountant.accessToken())
                        .exchange())
                .hasStatus(HttpStatus.BAD_REQUEST);
    }

    @Test
    void theOriginalIsDownloadedAsItWasUploadedAndOnlyAsAPdf() throws Exception {
        var accountant = member(organization(), "ACCOUNTANT", null, null);
        var viewer = member(accountant.organizationId(), "VIEWER", null, null);
        var document = upload(accountant, "Rechnung März.bat", "%PDF- echo nothing");

        var result = download(viewer, document);

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(result.getResponse().getContentAsByteArray())
                .isEqualTo("%PDF- echo nothing".getBytes(StandardCharsets.US_ASCII));
        assertThat(result.getResponse().getContentType()).isEqualTo("application/pdf");
        assertThat(result.getResponse().getHeaders("X-Content-Type-Options")).containsExactly("nosniff");
        assertThat(result.getResponse().getHeader("Content-Disposition"))
                .startsWith("attachment;")
                .contains("filename*=UTF-8''Rechnung%20M%C3%A4rz.bat.pdf");
    }

    @Test
    void anotherOrganizationsDocumentIsNotFound() {
        var accountant = member(organization(), "ACCOUNTANT", null, null);
        var document = upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        var stranger = member(organization(), "OWNER", null, null);

        assertThat(download(stranger, document)).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(list(stranger, "INBOX"))
                .bodyJson()
                .extractingPath("$.documents")
                .asArray()
                .isEmpty();
    }

    private MvcTestResult list(Member member, String view) {
        return mvc.get()
                .uri("/api/organizations/current/documents?view={view}", view)
                .with(member.accessToken())
                .exchange();
    }

    private MvcTestResult download(Member member, UUID document) {
        return mvc.get()
                .uri("/api/organizations/current/documents/{id}/file", document)
                .with(member.accessToken())
                .exchange();
    }

    private UUID upload(Member member, String fileName, String content) {
        var result = mvc.post()
                .uri("/api/organizations/current/documents")
                .multipart()
                .file(new MockMultipartFile(
                        "file", fileName, "application/pdf", content.getBytes(StandardCharsets.US_ASCII)))
                .with(member.accessToken())
                .exchange();
        assertThat(result).hasStatus(HttpStatus.CREATED);
        try {
            return UUID.fromString(
                    result.getResponse().getContentAsString().replaceAll(".*\"id\":\"([^\"]+)\".*", "$1"));
        } catch (java.io.UnsupportedEncodingException e) {
            throw new IllegalStateException(e);
        }
    }

    private UUID organization() {
        return superuser
                .sql("insert into organizations (name, type) values ('Muster GmbH', 'COMPANY') returning id")
                .query(UUID.class)
                .single();
    }

    private Member member(UUID organizationId, String role, String firstName, String lastName) {
        var email = "member-" + UUID.randomUUID() + "@example.com";
        var userId = superuser
                .sql("insert into users (email, password_hash, first_name, last_name) values (?, 'unused', ?, ?)"
                        + " returning id")
                .params(email, firstName, lastName)
                .query(UUID.class)
                .single();
        superuser
                .sql("insert into memberships (tenant_id, user_id, role) values (?, ?, ?)")
                .params(organizationId, userId, role)
                .update();
        return new Member(userId, organizationId, email);
    }

    private static String body(MvcTestResult result) {
        try {
            return result.getResponse().getContentAsString();
        } catch (java.io.UnsupportedEncodingException e) {
            throw new IllegalStateException(e);
        }
    }

    private record Member(UUID userId, UUID organizationId, String email) {

        RequestPostProcessor accessToken() {
            return jwt().jwt(token -> token.subject(userId.toString())
                    .claim("sid", UUID.randomUUID().toString())
                    .claim("org", organizationId.toString()));
        }
    }
}
