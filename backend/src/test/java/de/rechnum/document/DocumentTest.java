package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class DocumentTest {

    @Test
    void keepsItsUploadTimeAsPreciseAsTheDatabase() {
        var document = new Document(
                UUID.randomUUID(),
                "RE-4711.pdf",
                DocumentKind.PDF,
                182_000,
                "9f2c41e8".repeat(8),
                UUID.randomUUID(),
                Instant.parse("2026-11-16T10:00:00.123456789Z"),
                null);

        assertThat(document.getUploadedAt()).isEqualTo(Instant.parse("2026-11-16T10:00:00.123456Z"));
    }

    @Test
    void anExactCopyNeedsAttentionAndAnythingElseIsReceived() {
        var original = new Document(
                UUID.randomUUID(),
                "RE.pdf",
                DocumentKind.PDF,
                1,
                "0".repeat(64),
                UUID.randomUUID(),
                Instant.now(),
                null);
        var copy = new Document(
                UUID.randomUUID(),
                "RE.pdf",
                DocumentKind.PDF,
                1,
                "0".repeat(64),
                UUID.randomUUID(),
                Instant.now(),
                original.getId());

        assertThat(original.getState()).isEqualTo(DocumentState.RECEIVED);
        assertThat(copy.getState()).isEqualTo(DocumentState.NEEDS_ATTENTION);
    }
}
