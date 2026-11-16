package de.rechnum.document;

import com.google.cloud.storage.BlobInfo;
import com.google.cloud.storage.Storage;
import de.rechnum.RechnumProperties;
import java.io.IOException;
import java.io.InputStream;
import java.nio.channels.Channels;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HexFormat;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * The original files of documents in Cloud Storage (ADR 0030). One object per document, named by its organization and
 * id, never by the file's own name; never public, and read only through the backend.
 */
@Component
class DocumentFiles {

    private final Storage storage;
    private final String bucket;

    DocumentFiles(Storage storage, RechnumProperties properties) {
        this.storage = storage;
        this.bucket = properties.documents().bucket();
    }

    /**
     * Stores a document's file as it arrives, without a retention yet: that is set once its row is committed, so a file
     * is never kept that no record knows of (ADR 0030). The hash is taken while the bytes pass, so it is the hash of
     * exactly what was stored.
     */
    StoredFile store(UUID organizationId, UUID documentId, InputStream content) throws IOException {
        var blob = BlobInfo.newBuilder(bucket, objectName(organizationId, documentId))
                .setContentType("application/pdf")
                .build();
        var digest = sha256();
        long size;
        // A document is stored once: an object of the same name is never overwritten.
        try (var writer = storage.writer(blob, Storage.BlobWriteOption.doesNotExist());
                var hashed = new DigestInputStream(content, digest)) {
            size = hashed.transferTo(Channels.newOutputStream(writer));
        }
        return new StoredFile(size, HexFormat.of().formatHex(digest.digest()));
    }

    /**
     * Keeps the file until the given time. `Unlocked`: the backend's service account may neither delete the file nor
     * shorten the period, but the release of a document can still lock it from the voucher's own year (ADR 0030).
     */
    void retainUntil(UUID organizationId, UUID documentId, Instant until) {
        storage.update(BlobInfo.newBuilder(bucket, objectName(organizationId, documentId))
                .setRetention(BlobInfo.Retention.newBuilder()
                        .setMode(BlobInfo.Retention.Mode.UNLOCKED)
                        .setRetainUntilTime(until.atOffset(ZoneOffset.UTC))
                        .build())
                .build());
    }

    static String objectName(UUID organizationId, UUID documentId) {
        return "documents/" + organizationId + "/" + documentId;
    }

    private static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("Every Java platform has SHA-256", e);
        }
    }

    /**
     * @param size the number of bytes stored
     * @param sha256 the SHA-256 hash of the stored bytes, in lowercase hex
     */
    record StoredFile(long size, String sha256) {}
}
