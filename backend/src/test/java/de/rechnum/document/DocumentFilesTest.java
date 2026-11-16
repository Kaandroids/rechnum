package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.google.cloud.storage.BlobId;
import com.google.cloud.storage.Storage;
import com.google.cloud.storage.StorageException;
import de.rechnum.DocumentStorage;
import de.rechnum.TestcontainersConfiguration;
import java.io.ByteArrayInputStream;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;

@SpringBootTest
@Import(TestcontainersConfiguration.class)
class DocumentFilesTest {

    @Autowired
    DocumentFiles files;

    @Autowired
    Storage storage;

    @BeforeEach
    void bucket() {
        DocumentStorage.ensureBucket(storage);
    }

    @Test
    void storesTheFileUnderItsOrganizationAndIdWithItsHash() throws Exception {
        var organization = UUID.randomUUID();
        var document = UUID.randomUUID();
        var content = "%PDF-1.7 an invoice".getBytes();

        var stored = files.store(organization, document, new ByteArrayInputStream(content));

        var blob = storage.get(BlobId.of(DocumentStorage.BUCKET, "documents/" + organization + "/" + document));
        assertThat(blob.getContent()).isEqualTo(content);
        assertThat(blob.getContentType()).isEqualTo("application/pdf");
        assertThat(stored.size()).isEqualTo(content.length);
        assertThat(stored.sha256())
                .isEqualTo(HexFormat.of()
                        .formatHex(MessageDigest.getInstance("SHA-256").digest(content)));
    }

    @Test
    void neverOverwritesAStoredFile() throws Exception {
        var organization = UUID.randomUUID();
        var document = UUID.randomUUID();
        files.store(organization, document, new ByteArrayInputStream("%PDF- first".getBytes()));

        assertThatThrownBy(
                        () -> files.store(organization, document, new ByteArrayInputStream("%PDF- second".getBytes())))
                .isInstanceOfSatisfying(
                        StorageException.class, e -> assertThat(e.getCode()).isEqualTo(412));
        var blob = storage.get(BlobId.of(DocumentStorage.BUCKET, DocumentFiles.objectName(organization, document)));
        assertThat(blob.getContent()).isEqualTo("%PDF- first".getBytes());
    }
}
