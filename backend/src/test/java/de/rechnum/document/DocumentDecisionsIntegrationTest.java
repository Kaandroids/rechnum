package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;

import de.rechnum.AuditTrail;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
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
class DocumentDecisionsIntegrationTest {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Test
    void aDiscardedDocumentGoesToTheTrashAndIsRecorded() {
        var accountant = member(organization(), "ACCOUNTANT");
        var document = upload(accountant, "Newsletter.pdf", "%PDF- Newsletter");

        var result = decide(accountant, document, "discard");

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(result).bodyJson().extractingPath("$.discardedAt").isNotNull();
        assertThat(inTrash(document)).isTrue();
        assertThat(AuditTrail.actions(superuser, accountant.organizationId()))
                .containsExactly("document.uploaded", "document.discarded");
        assertThat(decide(accountant, document, "discard")).hasStatus(HttpStatus.CONFLICT);
    }

    @Test
    void aRestoredDocumentReturnsToTheStateItHad() {
        var accountant = member(organization(), "ACCOUNTANT");
        upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        var copy = upload(accountant, "RE-4711 (1).pdf", "%PDF- RE-4711");
        decide(accountant, copy, "discard");

        var result = decide(accountant, copy, "restore");

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(result).bodyJson().extractingPath("$.state").isEqualTo("NEEDS_ATTENTION");
        assertThat(result).bodyJson().extractingPath("$.discardedAt").isNull();
        assertThat(AuditTrail.actions(superuser, accountant.organizationId()).getLast())
                .isEqualTo("document.restored");
        assertThat(decide(accountant, copy, "restore")).hasStatus(HttpStatus.CONFLICT);
    }

    @Test
    void aRestoredDocumentIsComparedWithACopyThatCameWhileItWasInTheTrash() {
        var accountant = member(organization(), "ACCOUNTANT");
        var first = upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        decide(accountant, first, "discard");
        var second = upload(accountant, "RE-4711 neu.pdf", "%PDF- RE-4711");

        var result = decide(accountant, first, "restore");

        assertThat(result).bodyJson().extractingPath("$.state").isEqualTo("NEEDS_ATTENTION");
        assertThat(result).bodyJson().extractingPath("$.duplicateOf").isEqualTo(second.toString());
        assertThat(AuditTrail.entries(superuser, accountant.organizationId()).getLast())
                .contains("\"duplicateOf\": \"" + second + "\"");
    }

    @Test
    void aKeptDocumentStaysKeptThroughTheTrash() {
        var accountant = member(organization(), "ACCOUNTANT");
        var original = upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        var copy = upload(accountant, "RE-4711 (1).pdf", "%PDF- RE-4711");

        var kept = decide(accountant, copy, "keep");
        assertThat(kept).hasStatus(HttpStatus.OK);
        assertThat(kept).bodyJson().extractingPath("$.state").isEqualTo("RECEIVED");
        assertThat(kept).bodyJson().extractingPath("$.duplicateOf").isEqualTo(original.toString());
        assertThat(AuditTrail.actions(superuser, accountant.organizationId()).getLast())
                .isEqualTo("document.kept");

        decide(accountant, copy, "discard");
        assertThat(decide(accountant, copy, "restore"))
                .bodyJson()
                .extractingPath("$.state")
                .isEqualTo("RECEIVED");
    }

    @Test
    void onlyADocumentInDoubtOutsideTheTrashCanBeKept() {
        var accountant = member(organization(), "ACCOUNTANT");
        var document = upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        assertThat(decide(accountant, document, "keep")).hasStatus(HttpStatus.CONFLICT);

        var copy = upload(accountant, "RE-4711 (1).pdf", "%PDF- RE-4711");
        decide(accountant, copy, "discard");
        assertThat(decide(accountant, copy, "keep")).hasStatus(HttpStatus.CONFLICT);
    }

    @Test
    void aViewerDecidesNothingAndAnotherOrganizationsDocumentIsNotFound() {
        var accountant = member(organization(), "ACCOUNTANT");
        var document = upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        var viewer = member(accountant.organizationId(), "VIEWER");
        var stranger = member(organization(), "OWNER");

        assertThat(decide(viewer, document, "discard")).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(decide(stranger, document, "discard")).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(inTrash(document)).isFalse();
    }

    private MvcTestResult decide(Member member, UUID document, String decision) {
        return mvc.post()
                .uri("/api/organizations/current/documents/{id}/{decision}", document, decision)
                .with(member.accessToken())
                .exchange();
    }

    private boolean inTrash(UUID document) {
        return superuser
                .sql("select discarded_at is not null from documents where id = ?")
                .param(document)
                .query(Boolean.class)
                .single();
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

    private Member member(UUID organizationId, String role) {
        var userId = superuser
                .sql("insert into users (email, password_hash) values (?, 'unused') returning id")
                .param("member-" + UUID.randomUUID() + "@example.com")
                .query(UUID.class)
                .single();
        superuser
                .sql("insert into memberships (tenant_id, user_id, role) values (?, ?, ?)")
                .params(organizationId, userId, role)
                .update();
        return new Member(userId, organizationId);
    }

    private record Member(UUID userId, UUID organizationId) {

        RequestPostProcessor accessToken() {
            return jwt().jwt(token -> token.subject(userId.toString())
                    .claim("sid", UUID.randomUUID().toString())
                    .claim("org", organizationId.toString()));
        }
    }
}
