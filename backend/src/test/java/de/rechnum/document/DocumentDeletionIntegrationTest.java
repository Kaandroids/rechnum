package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doThrow;

import com.google.cloud.storage.BlobId;
import com.google.cloud.storage.Storage;
import de.rechnum.AuditTrail;
import de.rechnum.RechnumProperties;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import java.util.ArrayList;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class DocumentDeletionIntegrationTest {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private Storage storage;

    @Autowired
    private RechnumProperties properties;

    // The real files, except where a test lets their deletion fail.
    @MockitoSpyBean
    private DocumentFiles files;

    @Autowired
    private DocumentFileTasks tasks;

    private DocumentFixtures fixtures;

    @BeforeEach
    void fixtures() {
        fixtures = new DocumentFixtures(mvc, superuser);
    }

    @Test
    void anOwnerDeletesADocumentInTheTrashForGoodAndTheLogKeepsThatItExisted() {
        var owner = fixtures.member(fixtures.organization(), "OWNER");
        var document = fixtures.upload(owner, "Newsletter.pdf", "%PDF- Newsletter");
        discard(owner, document);

        var result = delete(owner, document);

        assertThat(result).hasStatus(HttpStatus.NO_CONTENT);
        assertThat(count("select count(*) from documents where id = ?", document))
                .isZero();
        assertThat(storage.get(BlobId.of(
                        properties.documents().bucket(), DocumentFiles.objectName(owner.organizationId(), document))))
                .isNull();
        assertThat(AuditTrail.entries(superuser, owner.organizationId()).getLast())
                .startsWith("document.deleted " + owner.email() + " {")
                .contains("\"fileName\": \"Newsletter.pdf\"", "\"sha256\": ");
    }

    @Test
    void onlyADocumentInTheTrashCanBeDeleted() {
        var owner = fixtures.member(fixtures.organization(), "OWNER");
        var document = fixtures.upload(owner, "RE-4711.pdf", "%PDF- RE-4711");

        assertThat(delete(owner, document)).hasStatus(HttpStatus.CONFLICT);
        assertThat(count("select count(*) from documents where id = ?", document))
                .isOne();
    }

    @Test
    void onlyOwnersAndAdminsDeleteAndOnlyTheirOrganizationsDocuments() {
        var organization = fixtures.organization();
        var accountant = fixtures.member(organization, "ACCOUNTANT");
        var admin = fixtures.member(organization, "ADMIN");
        var stranger = fixtures.member(fixtures.organization(), "OWNER");
        var document = fixtures.upload(accountant, "Newsletter.pdf", "%PDF- Newsletter");
        discard(accountant, document);

        assertThat(delete(accountant, document)).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(delete(stranger, document)).hasStatus(HttpStatus.NOT_FOUND);
        assertThat(delete(admin, document)).hasStatus(HttpStatus.NO_CONTENT);
    }

    @Test
    void deletingAnOriginalClearsTheDoubtOfItsCopiesAndRecordsIt() {
        var owner = fixtures.member(fixtures.organization(), "OWNER");
        var original = fixtures.upload(owner, "RE-4711.pdf", "%PDF- RE-4711");
        var copy = fixtures.upload(owner, "RE-4711 (1).pdf", "%PDF- RE-4711");
        discard(owner, original);

        assertThat(delete(owner, original)).hasStatus(HttpStatus.NO_CONTENT);

        var row = superuser
                .sql("select state, duplicate_of from documents where id = ?")
                .param(copy)
                .query()
                .singleRow();
        assertThat(row.get("state")).isEqualTo("RECEIVED");
        assertThat(row.get("duplicate_of")).isNull();
        assertThat(AuditTrail.actions(superuser, owner.organizationId()))
                .endsWith("document.discarded", "document.doubt_cleared", "document.deleted");
    }

    @Test
    void twoDeletionsAtOnceNeverFailTheServer() throws Exception {
        var owner = fixtures.member(fixtures.organization(), "OWNER");
        var document = fixtures.upload(owner, "Newsletter.pdf", "%PDF- Newsletter");
        discard(owner, document);
        var start = new CountDownLatch(1);
        var statuses = new ArrayList<Integer>();
        try (var executor = Executors.newFixedThreadPool(2)) {
            var deletions = new ArrayList<Future<MvcTestResult>>();
            for (var i = 0; i < 2; i++) {
                deletions.add(executor.submit(() -> {
                    start.await();
                    return delete(owner, document);
                }));
            }
            start.countDown();
            for (var deletion : deletions) {
                statuses.add(deletion.get(30, TimeUnit.SECONDS).getResponse().getStatus());
            }
        }

        assertThat(statuses).containsOnlyOnce(204).doesNotContain(500);
        assertThat(AuditTrail.actions(superuser, owner.organizationId())).containsOnlyOnce("document.deleted");
    }

    @Test
    void aFileThatCannotBeDeletedLeavesTheDeletionDoneAndRecorded() {
        var owner = fixtures.member(fixtures.organization(), "OWNER");
        var document = fixtures.upload(owner, "Newsletter.pdf", "%PDF- Newsletter");
        discard(owner, document);
        doThrow(new IllegalStateException("Cloud Storage unavailable"))
                .when(files)
                .delete(owner.organizationId(), document);

        assertThat(delete(owner, document)).hasStatus(HttpStatus.NO_CONTENT);
        assertThat(count("select count(*) from documents where id = ?", document))
                .isZero();
        assertThat(AuditTrail.actions(superuser, owner.organizationId())).endsWith("document.deleted");

        // Its task deletes the file once Cloud Storage answers again.
        assertThat(count("select count(*) from document_file_tasks where document_id = ?", document))
                .isOne();
        org.mockito.Mockito.reset(files);
        tasks.work();
        assertThat(storage.get(BlobId.of(
                        properties.documents().bucket(), DocumentFiles.objectName(owner.organizationId(), document))))
                .isNull();
        assertThat(count("select count(*) from document_file_tasks where document_id = ?", document))
                .isZero();
    }

    @Test
    void aKeptCopyLosesOnlyItsLinkToTheDeletedOriginalWhichTheDeletionRecords() {
        var owner = fixtures.member(fixtures.organization(), "OWNER");
        var original = fixtures.upload(owner, "RE-4711.pdf", "%PDF- RE-4711");
        var copy = fixtures.upload(owner, "RE-4711 (1).pdf", "%PDF- RE-4711");
        mvc.post()
                .uri("/api/organizations/current/documents/{id}/keep", copy)
                .with(owner.accessToken())
                .exchange();
        discard(owner, original);

        assertThat(delete(owner, original)).hasStatus(HttpStatus.NO_CONTENT);

        assertThat(AuditTrail.actions(superuser, owner.organizationId())).doesNotContain("document.doubt_cleared");
        assertThat(AuditTrail.entries(superuser, owner.organizationId()).getLast())
                .contains("\"copies\": [\"" + copy + "\"]");
        assertThat(superuser
                        .sql("select state from documents where id = ?")
                        .param(copy)
                        .query(String.class)
                        .single())
                .isEqualTo("RECEIVED");
    }

    @Test
    void theTrashStillShowsThatSomeoneDiscardedADocumentOnceTheirAccountIsDeleted() {
        var organization = fixtures.organization();
        var owner = fixtures.member(organization, "OWNER");
        var lea = fixtures.member(organization, "ACCOUNTANT", "Lea", "Koch");
        var document = fixtures.upload(owner, "Newsletter.pdf", "%PDF- Newsletter");
        discard(lea, document);
        superuser.sql("delete from users where id = ?").param(lea.userId()).update();

        var trash = mvc.get()
                .uri("/api/organizations/current/documents?view=TRASH")
                .with(owner.accessToken())
                .exchange();

        assertThat(trash)
                .bodyJson()
                .extractingPath("$.documents[0].discardedBy")
                .isNotNull();
        assertThat(trash)
                .bodyJson()
                .extractingPath("$.documents[0].discardedBy.firstName")
                .isNull();
    }

    @Test
    void theTrashShowsWhoDiscardedADocumentUntilItIsRestored() {
        var organization = fixtures.organization();
        var lea = fixtures.member(organization, "ACCOUNTANT", "Lea", "Koch");
        var document = fixtures.upload(lea, "Newsletter.pdf", "%PDF- Newsletter");
        discard(lea, document);

        var trash = mvc.get()
                .uri("/api/organizations/current/documents?view=TRASH")
                .with(lea.accessToken())
                .exchange();
        assertThat(trash)
                .bodyJson()
                .extractingPath("$.documents[0].discardedBy.firstName")
                .isEqualTo("Lea");

        mvc.post()
                .uri("/api/organizations/current/documents/{id}/restore", document)
                .with(lea.accessToken())
                .exchange();
        assertThat(superuser
                        .sql("select discarded_by is null from documents where id = ?")
                        .param(document)
                        .query(Boolean.class)
                        .single())
                .isTrue();
    }

    private void discard(DocumentFixtures.Member member, UUID document) {
        assertThat(mvc.post()
                        .uri("/api/organizations/current/documents/{id}/discard", document)
                        .with(member.accessToken())
                        .exchange())
                .hasStatus(HttpStatus.OK);
    }

    private MvcTestResult delete(DocumentFixtures.Member member, UUID document) {
        return mvc.delete()
                .uri("/api/organizations/current/documents/{id}", document)
                .with(member.accessToken())
                .exchange();
    }

    private int count(String sql, UUID id) {
        return superuser.sql(sql).param(id).query(Integer.class).single();
    }
}
