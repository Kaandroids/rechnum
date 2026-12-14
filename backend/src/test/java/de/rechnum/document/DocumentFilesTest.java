package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.google.cloud.storage.BlobId;
import com.google.cloud.storage.Storage;
import com.google.cloud.storage.StorageException;
import de.rechnum.RechnumProperties;
import de.rechnum.TestcontainersConfiguration;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.SequenceInputStream;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.UUID;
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

    @Autowired
    RechnumProperties properties;

    private BlobId objectOf(UUID organization, UUID document) {
        return BlobId.of(properties.documents().bucket(), "documents/" + organization + "/" + document);
    }

    @Test
    void storesTheFileUnderItsOrganizationAndIdWithItsHash() throws Exception {
        var organization = UUID.randomUUID();
        var document = UUID.randomUUID();
        var content = "%PDF-1.7 an invoice".getBytes();

        var stored = files.store(organization, document, new ByteArrayInputStream(content), "application/pdf");

        var blob = storage.get(objectOf(organization, document));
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
        files.store(organization, document, new ByteArrayInputStream("%PDF- first".getBytes()), "application/pdf");

        assertThatThrownBy(() -> files.store(
                        organization, document, new ByteArrayInputStream("%PDF- second".getBytes()), "application/pdf"))
                .isInstanceOfSatisfying(
                        StorageException.class, e -> assertThat(e.getCode()).isEqualTo(412));
        var blob = storage.get(objectOf(organization, document));
        assertThat(blob.getContent()).isEqualTo("%PDF- first".getBytes());
    }

    @Test
    void leavesNoCutOffFileWhenTheUploadBreaksOff() {
        var organization = UUID.randomUUID();
        var document = UUID.randomUUID();
        // More than one upload chunk arrives, then the connection is lost.
        var breaksOff = new SequenceInputStream(
                new ByteArrayInputStream(new byte[DocumentFiles.UPLOAD_CHUNK_BYTES + 1000]), new InputStream() {
                    @Override
                    public int read() throws IOException {
                        throw new IOException("Connection reset");
                    }
                });

        assertThatThrownBy(() -> files.store(organization, document, breaksOff, "application/pdf"))
                .isInstanceOf(IOException.class);
        assertThat(storage.get(objectOf(organization, document))).isNull();
    }
}
