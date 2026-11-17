package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;

import com.google.cloud.storage.BlobId;
import com.google.cloud.storage.Storage;
import de.rechnum.RechnumProperties;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import java.io.ByteArrayInputStream;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;

@SpringBootTest
@Import(TestcontainersConfiguration.class)
class FilesWithoutRowTest {

    @Autowired
    private FilesWithoutRow job;

    @Autowired
    private DocumentFiles files;

    @Autowired
    private Storage storage;

    @Autowired
    private RechnumProperties properties;

    @Autowired
    private Superuser superuser;

    @Test
    void removesStoredFilesWithoutARowAndKeepsTheOthers() throws Exception {
        var organization = organization();
        var withRow = store(organization);
        insertRow(organization, withRow);
        var withoutRow = store(organization);

        // Both stored before the cutoff, as an hour later.
        job.removeStoredBefore(Instant.now().plusSeconds(60));

        assertThat(stored(organization, withRow)).isTrue();
        assertThat(stored(organization, withoutRow)).isFalse();
    }

    @Test
    void leavesAFileStoredAfterTheCutoffForItsUploadToFinish() throws Exception {
        var organization = organization();
        var uploading = store(organization);

        job.removeStoredBefore(Instant.now().minus(FilesWithoutRow.GRACE));

        assertThat(stored(organization, uploading)).isTrue();
    }

    @Test
    void looksForTheRowInTheOrganizationTheFileBelongsTo() throws Exception {
        var muster = organization();
        var mueller = organization();
        var document = store(mueller);
        // The same id in another organization does not make the file one with a row.
        insertRow(muster, document);

        job.removeStoredBefore(Instant.now().plusSeconds(60));

        assertThat(stored(mueller, document)).isFalse();
    }

    @Test
    void runsOnOneInstanceAtATime() throws Exception {
        var organization = organization();
        var withoutRow = store(organization);
        superuser
                .sql("select pg_advisory_lock(hashtextextended('document-files-without-row', 0))")
                .query()
                .singleValue();
        try {
            assertThat(job.removeStoredBefore(Instant.now().plusSeconds(60))).isEqualTo(-1);
            assertThat(stored(organization, withoutRow)).isTrue();
        } finally {
            superuser
                    .sql("select pg_advisory_unlock(hashtextextended('document-files-without-row', 0))")
                    .query()
                    .singleValue();
        }
    }

    private UUID store(UUID organization) throws Exception {
        var document = UUID.randomUUID();
        files.store(organization, document, new ByteArrayInputStream("%PDF- a file".getBytes()));
        return document;
    }

    private boolean stored(UUID organization, UUID document) {
        return storage.get(BlobId.of(properties.documents().bucket(), DocumentFiles.objectName(organization, document)))
                != null;
    }

    private void insertRow(UUID organization, UUID document) {
        superuser.sql("""
                        insert into documents (id, tenant_id, file_name, size_bytes, sha256, uploaded_at,
                            retention_ends_at, state)
                        values (?, ?, 'RE.pdf', 12, ?, now(), now() + interval '10 years', 'RECEIVED')""").params(document, organization, "0".repeat(64)).update();
    }

    private UUID organization() {
        return superuser
                .sql("insert into organizations (name, type) values ('Muster GmbH', 'COMPANY') returning id")
                .query(UUID.class)
                .single();
    }
}
