package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.ratelimit.RateLimiter;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class DocumentReadingIntegrationTest {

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
    private RateLimiter rateLimiter;

    @Test
    void eachViewListsItsDocumentsNewestFirstWithWhoUploadedThem() throws Exception {
        var organization = fixtures.organization();
        var accountant = fixtures.member(organization, "ACCOUNTANT", "Lea", "Koch");
        var viewer = fixtures.member(organization, "VIEWER", null, null);
        var miete = fixtures.upload(accountant, "Miete_Dezember.pdf", "%PDF- Miete");
        var rechnung = fixtures.upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        var kopie = fixtures.upload(accountant, "RE-4711 (1).pdf", "%PDF- RE-4711");
        var newsletter = fixtures.upload(accountant, "Newsletter.pdf", "%PDF- Newsletter");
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
        // The checksum the audit log keeps, so a person deleting the file can tell which one it was.
        assertThat(inbox)
                .bodyJson()
                .extractingPath("$.documents[0].sha256")
                .isEqualTo(HexFormat.of()
                        .formatHex(MessageDigest.getInstance("SHA-256").digest("%PDF- RE-4711".getBytes())));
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
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT", null, null);
        var first = fixtures.upload(accountant, "1.pdf", "%PDF- 1");
        var second = fixtures.upload(accountant, "2.pdf", "%PDF- 2");
        var third = fixtures.upload(accountant, "3.pdf", "%PDF- 3");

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
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT", null, null);
        var ids = new java.util.ArrayList<String>();
        for (var i = 0; i < 3; i++) {
            ids.add(superuser
                    .sql("""
                            insert into documents (tenant_id, file_name, kind, size_bytes, sha256, uploaded_at,
                                retention_ends_at, state)
                            values (?, 'same.pdf', 'PDF', 1, ?, '2026-11-16T10:00:00Z', '2035-12-31T23:00:00Z', 'RECEIVED')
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
            seen.add(JsonPath.read(DocumentFixtures.body(page), "$.documents[0].id"));
            beforeId = JsonPath.read(DocumentFixtures.body(page), "$.nextId");
        }

        assertThat(seen).containsExactlyInAnyOrderElementsOf(ids);
        assertThat(beforeId).isNull();
    }

    @Test
    void anUploadersEmailIsShownOnlyWhileTheyAreAMemberWithoutAName() {
        var organization = fixtures.organization();
        var named = fixtures.member(organization, "ACCOUNTANT", "Lea", "Koch");
        var unnamed = fixtures.member(organization, "ACCOUNTANT", null, null);
        fixtures.upload(named, "Lea.pdf", "%PDF- Lea");
        fixtures.upload(unnamed, "Unnamed.pdf", "%PDF- Unnamed");
        var viewer = fixtures.member(organization, "VIEWER", null, null);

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
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT", null, null);
        var withoutFile = superuser
                .sql("""
                        insert into documents (tenant_id, file_name, kind, size_bytes, sha256, uploaded_at,
                            retention_ends_at, state)
                        values (?, 'gone.pdf', 'PDF', 10, ?, now(), now() + interval '10 years', 'RECEIVED')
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
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT", null, null);
        var document = fixtures.upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        rateLimiter.consume(
                DocumentRateLimits.DOWNLOADS_PER_MEMBER,
                accountant.userId() + ":" + accountant.organizationId(),
                DocumentRateLimits.DOWNLOADS_PER_MEMBER.requests());

        assertThat(download(accountant, document)).hasStatus(HttpStatus.TOO_MANY_REQUESTS);
    }

    @Test
    void halfACursorIsRefused() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT", null, null);

        assertThat(mvc.get()
                        .uri("/api/organizations/current/documents?beforeId={id}", UUID.randomUUID())
                        .with(accountant.accessToken())
                        .exchange())
                .hasStatus(HttpStatus.BAD_REQUEST);
    }

    @Test
    void theOriginalIsDownloadedAsItWasUploadedAndOnlyAsAPdf() throws Exception {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT", null, null);
        var viewer = fixtures.member(accountant.organizationId(), "VIEWER", null, null);
        var document = fixtures.upload(accountant, "Rechnung März.bat", "%PDF- echo nothing");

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
    void anXmlOriginalIsDownloadedAsXmlAndNeverShown() throws Exception {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT", null, null);
        var xml = HardenedXmlTest.sample("xrechnung-cii.xml");
        var document = fixtures.upload(accountant, "Rechnung 123456XX", xml.getBytes(StandardCharsets.UTF_8));

        var result = download(accountant, document);

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(result.getResponse().getContentAsByteArray()).isEqualTo(xml.getBytes(StandardCharsets.UTF_8));
        assertThat(result.getResponse().getContentType()).isEqualTo("application/xml");
        assertThat(result.getResponse().getHeaders("X-Content-Type-Options")).containsExactly("nosniff");
        assertThat(result.getResponse().getHeader("Content-Disposition"))
                .startsWith("attachment;")
                .contains("filename*=UTF-8''Rechnung%20123456XX.xml");
    }

    // The window of a copy names its original, which may be in another view, such as the trash.
    @Test
    void oneDocumentIsReadInWhicheverViewItIs() {
        var organization = fixtures.organization();
        var accountant = fixtures.member(organization, "ACCOUNTANT", "Lea", "Koch");
        var viewer = fixtures.member(organization, "VIEWER", null, null);
        var original = fixtures.upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        superuser
                .sql("update documents set discarded_at = now(), discarded_by = ? where id = ?")
                .params(accountant.userId(), original)
                .update();

        var read = get(viewer, original);

        assertThat(read).hasStatus(HttpStatus.OK);
        assertThat(read).bodyJson().extractingPath("$.fileName").isEqualTo("RE-4711.pdf");
        assertThat(read).bodyJson().extractingPath("$.uploadedBy.firstName").isEqualTo("Lea");
        assertThat(read).bodyJson().extractingPath("$.discardedAt").isNotNull();
        assertThat(read).bodyJson().extractingPath("$.discardedBy.lastName").isEqualTo("Koch");
        assertThat(get(viewer, UUID.randomUUID())).hasStatus(HttpStatus.NOT_FOUND);
    }

    @Test
    void anotherOrganizationsDocumentIsNotFound() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT", null, null);
        var document = fixtures.upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        var stranger = fixtures.member(fixtures.organization(), "OWNER", null, null);

        assertThat(download(stranger, document)).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(get(stranger, document)).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(list(stranger, "INBOX"))
                .bodyJson()
                .extractingPath("$.documents")
                .asArray()
                .isEmpty();
    }

    @Test
    void aSearchFindsAPartOfTheFileNameInAnyCaseAndTakesWildcardsAsThemselves() {
        var organization = fixtures.organization();
        var anna = fixtures.member(organization, "ACCOUNTANT", "Anna", "Neumann");
        var kaiser = fixtures.upload(anna, "RE-4711_Kaiser_Buerobedarf.pdf", "%PDF- Kaiser");
        var percent = fixtures.upload(anna, "Rabatt_10%_Kaiser.pdf", "%PDF- Rabatt");
        fixtures.upload(anna, "NetHost_Rechnung.pdf", "%PDF- NetHost");
        // An underscore searched for must not stand for this space.
        fixtures.upload(anna, "Brief an Kaiser.pdf", "%PDF- Brief");
        // Holds "an" without the spaces around it.
        fixtures.upload(anna, "Kanzlei.pdf", "%PDF- Kanzlei");

        assertThat(search(anna, "{\"filter\": {\"query\": \"kAISer\"}}"))
                .bodyJson()
                .extractingPath("$.documents[*].id")
                .asArray()
                .hasSize(3);
        // Not a wildcard: only the name with a percent sign in it.
        assertThat(search(anna, "{\"filter\": {\"query\": \"%\"}}"))
                .bodyJson()
                .extractingPath("$.documents[*].id")
                .asArray()
                .containsExactly(percent.toString());
        assertThat(search(anna, "{\"filter\": {\"query\": \"_Kaiser\"}}"))
                .bodyJson()
                .extractingPath("$.documents[*].id")
                .asArray()
                .containsExactly(percent.toString(), kaiser.toString());
        assertThat(search(anna, "{\"filter\": {\"query\": \"" + "x".repeat(201) + "\"}}"))
                .hasStatus(HttpStatus.BAD_REQUEST);
        // Text the database cannot hold: a bad request, not a server error.
        assertThat(search(anna, "{\"filter\": {\"query\": \"a\u0000b\"}}")).hasStatus(HttpStatus.BAD_REQUEST);
        // Spaces typed on purpose are searched for.
        assertThat(search(anna, "{\"filter\": {\"query\": \" an \"}}"))
                .bodyJson()
                .extractingPath("$.documents[*].fileName")
                .asArray()
                .containsExactly("Brief an Kaiser.pdf");
        // The counts say how many match in each view.
        var counts = countSearch(anna, "{\"query\": \"kaiser\"}");
        assertThat(counts).bodyJson().extractingPath("$.inbox").isEqualTo(3);
    }

    @Test
    void aSearchKeepsToItsViewAndPages() throws Exception {
        var organization = fixtures.organization();
        var anna = fixtures.member(organization, "ACCOUNTANT", "Anna", "Neumann");
        var first = fixtures.upload(anna, "Kaiser_1.pdf", "%PDF- 1");
        var second = fixtures.upload(anna, "Kaiser_2.pdf", "%PDF- 2");
        var trashed = fixtures.upload(anna, "Kaiser_3.pdf", "%PDF- 3");
        superuser
                .sql("update documents set discarded_at = now() where id = ?")
                .param(trashed)
                .update();

        var page = search(anna, "{\"view\": \"INBOX\", \"filter\": {\"query\": \"kaiser\"}, \"size\": 1}");
        assertThat(page)
                .bodyJson()
                .extractingPath("$.documents[*].id")
                .asArray()
                .containsExactly(second.toString());
        var next = search(
                anna,
                "{\"filter\": {\"query\": \"kaiser\"}, \"size\": 1, \"beforeUploadedAt\": \""
                        + JsonPath.read(page.getResponse().getContentAsString(), "$.nextUploadedAt")
                        + "\", \"beforeId\": \"" + second + "\"}");
        assertThat(next)
                .bodyJson()
                .extractingPath("$.documents[*].id")
                .asArray()
                .containsExactly(first.toString());
        assertThat(search(anna, "{\"view\": \"TRASH\", \"filter\": {\"query\": \"kaiser\"}}"))
                .bodyJson()
                .extractingPath("$.documents[*].id")
                .asArray()
                .containsExactly(trashed.toString());
        assertThat(search(anna, "{\"view\": \"INBOX\"}")).hasStatus(HttpStatus.BAD_REQUEST);
    }

    @Test
    void theListAndTheCountsAreNarrowedByWhoUploadedAndSinceWhen() {
        var organization = fixtures.organization();
        var anna = fixtures.member(organization, "ACCOUNTANT", "Anna", "Neumann");
        var tobias = fixtures.member(organization, "ACCOUNTANT", "Tobias", "Weber");
        var old = fixtures.upload(anna, "Alt.pdf", "%PDF- Alt");
        var annas = fixtures.upload(anna, "Neu.pdf", "%PDF- Neu");
        var tobiass = fixtures.upload(tobias, "Tobias.pdf", "%PDF- Tobias");
        var trashed = fixtures.upload(tobias, "Weg.pdf", "%PDF- Weg");
        superuser
                .sql("update documents set uploaded_at = now() - interval '10 days' where id = ?")
                .param(old)
                .update();
        // At the very moment asked for: in.
        var since = java.time.Instant.now().minus(java.time.Duration.ofDays(7));
        superuser
                .sql("update documents set uploaded_at = ? where id = ?")
                .params(since.atOffset(java.time.ZoneOffset.UTC), annas)
                .update();
        superuser
                .sql("update documents set discarded_at = now() where id = ?")
                .param(trashed)
                .update();

        assertThat(search(anna, "{\"filter\": {\"uploadedBy\": \"" + anna.userId() + "\"}}"))
                .bodyJson()
                .extractingPath("$.documents[*].id")
                .asArray()
                .containsExactly(annas.toString(), old.toString());
        assertThat(search(anna, "{\"filter\": {\"uploadedSince\": \"" + since + "\"}}"))
                .bodyJson()
                .extractingPath("$.documents[*].id")
                .asArray()
                .containsExactly(tobiass.toString(), annas.toString());
        // Each view says how many match, so a search shows where else it found something.
        var counts = countSearch(anna, "{\"uploadedBy\": \"" + tobias.userId() + "\"}");
        assertThat(counts).bodyJson().extractingPath("$.inbox").isEqualTo(1);
        assertThat(counts).bodyJson().extractingPath("$.trash").isEqualTo(1);
    }

    @Test
    void theUploadersToFilterByAreNamedAsTheDocumentsNameThem() {
        var organization = fixtures.organization();
        var tobias = fixtures.member(organization, "ACCOUNTANT", "Tobias", "Weber");
        var anna = fixtures.member(organization, "ACCOUNTANT", "Anna", "Neumann");
        var nameless = fixtures.member(organization, "ACCOUNTANT", null, null);
        var gone = fixtures.member(organization, "ACCOUNTANT", "Gone", "Away");
        var left = fixtures.member(organization, "ACCOUNTANT", null, null);
        var umlaut = fixtures.member(organization, "ACCOUNTANT", "Özlem", "Yılmaz");
        var viewer = fixtures.member(organization, "VIEWER", "Vera", "Viewer");
        fixtures.upload(tobias, "a.pdf", "%PDF- a");
        fixtures.upload(anna, "b.pdf", "%PDF- b");
        fixtures.upload(nameless, "c.pdf", "%PDF- c");
        fixtures.upload(gone, "d.pdf", "%PDF- d");
        fixtures.upload(left, "e.pdf", "%PDF- e");
        fixtures.upload(umlaut, "f.pdf", "%PDF- f");
        superuser.sql("delete from users where id = ?").param(gone.userId()).update();
        // Left without a name: nothing to show them by.
        superuser
                .sql("delete from memberships where user_id = ?")
                .param(left.userId())
                .update();

        var uploaders = mvc.get()
                .uri("/api/organizations/current/documents/uploaders")
                .with(viewer.accessToken())
                .exchange();

        assertThat(uploaders).hasStatus(HttpStatus.OK);
        // Sorted by name; a deleted account nothing could be filtered by is left out; the viewer, who
        // uploaded nothing, is not listed.
        assertThat(uploaders)
                .bodyJson()
                .extractingPath("$[*].firstName")
                .asArray()
                .containsExactly("Anna", "Özlem", "Tobias", null);
        assertThat(uploaders).bodyJson().extractingPath("$[3].email").isEqualTo(nameless.email());
        assertThat(uploaders)
                .bodyJson()
                .extractingPath("$[0].userId")
                .isEqualTo(anna.userId().toString());
    }

    // A search term is often personal data: in the body, never in the URL (ADR 0036).
    private MvcTestResult search(DocumentFixtures.Member member, String body) {
        return mvc.post()
                .uri("/api/organizations/current/documents/search")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .with(member.accessToken())
                .exchange();
    }

    private MvcTestResult countSearch(DocumentFixtures.Member member, String body) {
        return mvc.post()
                .uri("/api/organizations/current/documents/search/counts")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .with(member.accessToken())
                .exchange();
    }

    private MvcTestResult list(DocumentFixtures.Member member, String view) {
        return mvc.get()
                .uri("/api/organizations/current/documents?view={view}", view)
                .with(member.accessToken())
                .exchange();
    }

    private MvcTestResult get(DocumentFixtures.Member member, UUID document) {
        return mvc.get()
                .uri("/api/organizations/current/documents/{id}", document)
                .with(member.accessToken())
                .exchange();
    }

    private MvcTestResult download(DocumentFixtures.Member member, UUID document) {
        return mvc.get()
                .uri("/api/organizations/current/documents/{id}/file", document)
                .with(member.accessToken())
                .exchange();
    }
}
