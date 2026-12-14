package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;

import com.google.cloud.storage.BlobId;
import com.google.cloud.storage.Storage;
import de.rechnum.RechnumProperties;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import java.io.ByteArrayInputStream;
import java.time.Duration;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest
@Import(TestcontainersConfiguration.class)
class DocumentFileTasksTest {

    @Autowired
    private DocumentFileTasks tasks;

    @Autowired
    private DocumentFiles files;

    @Autowired
    private Storage storage;

    @Autowired
    private RechnumProperties properties;

    @Autowired
    private Superuser superuser;

    @Autowired
    private TransactionTemplate transaction;

    @Test
    void removesTheFileOfAnUploadWhoseRowWasNeverCommittedOnceTheGraceIsOver() throws Exception {
        var organization = UUID.randomUUID();
        var document = UUID.randomUUID();
        tasks.uploading(organization, document);
        store(organization, document);
        age(document);

        tasks.work();

        assertThat(stored(organization, document)).isFalse();
        assertThat(taskOf(document)).isZero();
    }

    @Test
    void leavesAnUploadAloneWithinItsGrace() throws Exception {
        var organization = UUID.randomUUID();
        var document = UUID.randomUUID();
        tasks.uploading(organization, document);
        store(organization, document);

        tasks.work();

        assertThat(stored(organization, document)).isTrue();
        assertThat(taskOf(document)).isOne();
    }

    @Test
    void neverRemovesAFileWithoutATaskWhetherItHasARowOrNot() throws Exception {
        var organization = UUID.randomUUID();
        var document = UUID.randomUUID();
        store(organization, document);

        tasks.work();

        assertThat(stored(organization, document)).isTrue();
    }

    @Test
    void skipsTheTaskOfAnUploadStillCommitting() throws Exception {
        var organization = UUID.randomUUID();
        var document = UUID.randomUUID();
        tasks.uploading(organization, document);
        store(organization, document);
        age(document);
        // An upload's transaction holds its task from its first statement until it commits.
        superuser.sql("begin").update();
        superuser
                .sql("select 1 from document_file_tasks where document_id = ? for update")
                .param(document)
                .query()
                .listOfRows();
        try {
            // Skipped, not waited for: a run waiting for an upload would hang there.
            assertTimeoutPreemptively(Duration.ofSeconds(10), () -> tasks.work());
            assertThat(stored(organization, document)).isTrue();
        } finally {
            superuser.sql("rollback").update();
        }
    }

    @Test
    void anUploadWhoseTaskWasTakenFailsInsteadOfKeepingARowWithoutItsFile() {
        var document = UUID.randomUUID();

        assertThatThrownBy(() -> transaction.executeWithoutResult(status -> tasks.uploaded(document)))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void aNormalUploadLeavesNoTask() {
        var organization = UUID.randomUUID();
        var document = UUID.randomUUID();
        tasks.uploading(organization, document);

        transaction.executeWithoutResult(status -> tasks.uploaded(document));

        assertThat(taskOf(document)).isZero();
    }

    private void store(UUID organization, UUID document) throws Exception {
        files.store(organization, document, new ByteArrayInputStream("%PDF- a file".getBytes()), "application/pdf");
    }

    private void age(UUID document) {
        superuser
                .sql("update document_file_tasks set created_at = now() - interval '2 hours' where document_id = ?")
                .param(document)
                .update();
    }

    private int taskOf(UUID document) {
        return superuser
                .sql("select count(*) from document_file_tasks where document_id = ?")
                .param(document)
                .query(Integer.class)
                .single();
    }

    private boolean stored(UUID organization, UUID document) {
        return storage.get(BlobId.of(properties.documents().bucket(), DocumentFiles.objectName(organization, document)))
                != null;
    }
}
