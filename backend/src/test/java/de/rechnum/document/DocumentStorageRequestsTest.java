package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.google.cloud.WriteChannel;
import com.google.cloud.storage.Blob;
import com.google.cloud.storage.BlobId;
import com.google.cloud.storage.BlobInfo;
import com.google.cloud.storage.Storage;
import de.rechnum.RechnumProperties;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.URI;
import java.nio.ByteBuffer;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

// What the backend asks Cloud Storage for, and how it reacts, where the emulator does not show it: the emulator does
// not enforce retention (ADR 0034), which is checked once in staging, takes uploads in any chunk size and never stores
// other bytes than it was sent.
class DocumentStorageRequestsTest {

    private final Storage storage = mock(Storage.class);
    private final DocumentFiles files = new DocumentFiles(
            storage,
            new RechnumProperties(
                    URI.create("http://localhost:4200"),
                    new RechnumProperties.Mail("no-reply@rechnum.test"),
                    new RechnumProperties.Jwt("unused"),
                    new RechnumProperties.RateLimit("unused"),
                    new RechnumProperties.Documents("rechnum-documents", null),
                    null));

    @Test
    void locksAReleasedDocumentSoNobodyCanLiftOrShortenIt() {
        var organization = UUID.randomUUID();
        var document = UUID.randomUUID();
        var until = Instant.parse("2034-12-31T23:00:00Z");

        files.lock(organization, document, until);

        var request = ArgumentCaptor.forClass(BlobInfo.class);
        verify(storage).update(request.capture());
        assertThat(request.getValue().getBucket()).isEqualTo("rechnum-documents");
        assertThat(request.getValue().getName()).isEqualTo("documents/" + organization + "/" + document);
        assertThat(request.getValue().getRetention().getMode()).isEqualTo(BlobInfo.Retention.Mode.LOCKED);
        assertThat(request.getValue().getRetention().getRetainUntilTime().toInstant())
                .isEqualTo(until);
    }

    @Test
    void uploadsInSmallChunksSoUploadsAtOnceDoNotFillTheMemory() throws Exception {
        var writer = mock(WriteChannel.class);
        when(storage.writer(any(BlobInfo.class), any(Storage.BlobWriteOption[].class)))
                .thenReturn(writer);

        try {
            files.store(UUID.randomUUID(), UUID.randomUUID(), new ByteArrayInputStream(new byte[0]), "application/pdf");
        } catch (IOException expected) {
            // The mock stores nothing to compare with; only the chunk size matters here.
        }

        verify(writer).setChunkSize(1024 * 1024);
    }

    @Test
    void refusesAFileCloudStorageHoldsDifferentlyFromHowItArrived() throws Exception {
        var writer = mock(WriteChannel.class);
        when(writer.write(any(ByteBuffer.class))).thenAnswer(call -> {
            ByteBuffer bytes = call.getArgument(0);
            var written = bytes.remaining();
            bytes.position(bytes.limit());
            return written;
        });
        when(storage.writer(any(BlobInfo.class), any(Storage.BlobWriteOption[].class)))
                .thenReturn(writer);
        var stored = mock(Blob.class);
        // The CRC32C of other bytes than the ones sent.
        when(stored.getCrc32c()).thenReturn("AAAAAQ==");
        when(storage.get(any(BlobId.class))).thenReturn(stored);

        assertThatThrownBy(() -> files.store(
                        UUID.randomUUID(),
                        UUID.randomUUID(),
                        new ByteArrayInputStream("%PDF- sent".getBytes()),
                        "application/pdf"))
                .isInstanceOf(IOException.class)
                .hasMessageContaining("differs");
    }
}
