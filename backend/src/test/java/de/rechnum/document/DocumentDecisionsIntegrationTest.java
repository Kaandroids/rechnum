package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.AuditTrail;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class DocumentDecisionsIntegrationTest {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    private DocumentFixtures fixtures;

    @org.junit.jupiter.api.BeforeEach
    void fixtures() {
        fixtures = new DocumentFixtures(mvc, superuser);
    }

    @Test
    void aDiscardedDocumentGoesToTheTrashAndIsRecorded() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        var document = fixtures.upload(accountant, "Newsletter.pdf", "%PDF- Newsletter");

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
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        fixtures.upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        var copy = fixtures.upload(accountant, "RE-4711 (1).pdf", "%PDF- RE-4711");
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
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        var first = fixtures.upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        decide(accountant, first, "discard");
        var second = fixtures.upload(accountant, "RE-4711 neu.pdf", "%PDF- RE-4711");

        var result = decide(accountant, first, "restore");

        assertThat(result).bodyJson().extractingPath("$.state").isEqualTo("NEEDS_ATTENTION");
        assertThat(result).bodyJson().extractingPath("$.duplicateOf").isEqualTo(second.toString());
        assertThat(AuditTrail.entries(superuser, accountant.organizationId()).getLast())
                .contains("\"duplicateOf\": \"" + second + "\"");
    }

    @Test
    void aRestoredOriginalNeverBecomesACopyOfItsOwnCopy() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        var original = fixtures.upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        fixtures.upload(accountant, "RE-4711 (1).pdf", "%PDF- RE-4711");
        decide(accountant, original, "discard");

        var result = decide(accountant, original, "restore");

        assertThat(result).bodyJson().extractingPath("$.state").isEqualTo("RECEIVED");
        assertThat(result).bodyJson().extractingPath("$.duplicateOf").isNull();
    }

    @Test
    void aRestoredCopyReturnsToItsDoubtEvenWithItsOriginalInTheTrash() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        var original = fixtures.upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        var copy = fixtures.upload(accountant, "RE-4711 (1).pdf", "%PDF- RE-4711");
        decide(accountant, original, "discard");
        decide(accountant, copy, "discard");

        var result = decide(accountant, copy, "restore");

        assertThat(result).bodyJson().extractingPath("$.state").isEqualTo("NEEDS_ATTENTION");
        assertThat(result).bodyJson().extractingPath("$.duplicateOf").isEqualTo(original.toString());
    }

    @Test
    void aKeptDocumentStaysKeptThroughTheTrash() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        var original = fixtures.upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        var copy = fixtures.upload(accountant, "RE-4711 (1).pdf", "%PDF- RE-4711");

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
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        var document = fixtures.upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        assertThat(decide(accountant, document, "keep")).hasStatus(HttpStatus.CONFLICT);

        var copy = fixtures.upload(accountant, "RE-4711 (1).pdf", "%PDF- RE-4711");
        decide(accountant, copy, "discard");
        assertThat(decide(accountant, copy, "keep")).hasStatus(HttpStatus.CONFLICT);
    }

    @Test
    void aViewerDecidesNothingAndAnotherOrganizationsDocumentIsNotFound() {
        var accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
        var document = fixtures.upload(accountant, "RE-4711.pdf", "%PDF- RE-4711");
        var viewer = fixtures.member(accountant.organizationId(), "VIEWER");
        var stranger = fixtures.member(fixtures.organization(), "OWNER");

        assertThat(decide(viewer, document, "discard")).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(decide(stranger, document, "discard")).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(inTrash(document)).isFalse();
    }

    private MvcTestResult decide(DocumentFixtures.Member member, UUID document, String decision) {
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
}
