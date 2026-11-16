package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import com.google.cloud.storage.BlobInfo;
import com.google.cloud.storage.Storage;
import de.rechnum.RechnumProperties;
import java.net.URI;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

// The emulator does not enforce retention (ADR 0030): what the backend asks Cloud Storage for is checked here, and that
// Cloud Storage holds it is checked once in staging.
class DocumentRetentionTest {

    private final Storage storage = mock(Storage.class);
    private final DocumentFiles files = new DocumentFiles(
            storage,
            new RechnumProperties(
                    URI.create("http://localhost:4200"),
                    new RechnumProperties.Mail("no-reply@rechnum.test"),
                    new RechnumProperties.Jwt("unused"),
                    new RechnumProperties.RateLimit("unused"),
                    new RechnumProperties.Documents("rechnum-documents", null)));

    @Test
    void asksForARetentionTheBackendCannotLiftOrShorten() {
        var organization = UUID.randomUUID();
        var document = UUID.randomUUID();
        var until = Instant.parse("2034-12-31T23:00:00Z");

        files.retainUntil(organization, document, until);

        var request = ArgumentCaptor.forClass(BlobInfo.class);
        verify(storage).update(request.capture());
        assertThat(request.getValue().getBucket()).isEqualTo("rechnum-documents");
        assertThat(request.getValue().getName()).isEqualTo("documents/" + organization + "/" + document);
        assertThat(request.getValue().getRetention().getMode()).isEqualTo(BlobInfo.Retention.Mode.UNLOCKED);
        assertThat(request.getValue().getRetention().getRetainUntilTime().toInstant())
                .isEqualTo(until);
    }
}
