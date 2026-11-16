package de.rechnum.document;

import com.google.cloud.storage.BlobInfo;
import com.google.cloud.storage.Storage;
import de.rechnum.RechnumProperties;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.channels.Channels;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.HexFormat;
import java.util.UUID;
import java.util.zip.CRC32C;
import java.util.zip.CheckedInputStream;
import org.springframework.stereotype.Component;

/**
 * The original files of documents in Cloud Storage (ADR 0030). One object per document, named by its organization and
 * id, never by the file's own name; never public, and read only through the backend.
 */
@Component
class DocumentFiles {

    static final int UPLOAD_CHUNK_BYTES = 1024 * 1024;

    private final Storage storage;
    private final String bucket;

    DocumentFiles(Storage storage, RechnumProperties properties) {
        this.storage = storage;
        this.bucket = properties.documents().bucket();
    }

    /**
     * Stores a document's file as it arrives, without a retention yet: that is set once its row is committed, so a file
     * is never kept that no record knows of (ADR 0030). The hash is taken while the bytes pass, and Cloud Storage's own
     * checksum of the stored object is compared with them, so the hash recorded in the audit log is that of the file
     * kept.
     */
    StoredFile store(UUID organizationId, UUID documentId, InputStream content) throws IOException {
        var blob = BlobInfo.newBuilder(bucket, objectName(organizationId, documentId))
                .setContentType("application/pdf")
                .build();
        var sha256 = sha256();
        var crc32c = new CRC32C();
        // A document is stored once: an object of the same name is never overwritten.
        var writer = storage.writer(blob, Storage.BlobWriteOption.doesNotExist());
        // Instead of the client's 16 MiB, so uploads running at once do not each hold that much memory; Cloud Storage
        // takes multiples of 256 KiB.
        writer.setChunkSize(UPLOAD_CHUNK_BYTES);
        long size;
        try (var read = new DigestInputStream(new CheckedInputStream(content, crc32c), sha256)) {
            size = read.transferTo(Channels.newOutputStream(writer));
        }
        // Closed only once every byte has arrived: closing completes the upload, so a failure while reading leaves no
        // cut-off file behind, only an unfinished upload that Cloud Storage discards.
        writer.close();
        var stored = storage.get(blob.getBlobId());
        if (stored == null || !base64BigEndian(crc32c.getValue()).equals(stored.getCrc32c())) {
            // Without a row or a retention the file is removed by the cleanup of files nobody knows of (ADR 0030).
            throw new IOException("The stored file differs from the one received: " + blob.getName());
        }
        return new StoredFile(size, HexFormat.of().formatHex(sha256.digest()));
    }

    /**
     * Keeps the file until the given time, as an `Unlocked` retention, so the release can still set the end from the
     * voucher's own year and lock it (ADR 0030). Until then nobody can delete the file or shorten the period without
     * the permission to override an unlocked retention (`storage.objects.overrideUnlockedRetention`).
     */
    void retainUntil(UUID organizationId, UUID documentId, Instant until) {
        storage.update(BlobInfo.newBuilder(bucket, objectName(organizationId, documentId))
                .setRetention(BlobInfo.Retention.newBuilder()
                        .setMode(BlobInfo.Retention.Mode.UNLOCKED)
                        .setRetainUntilTime(until.atOffset(ZoneOffset.UTC))
                        .build())
                .build());
    }

    private static String base64BigEndian(long crc32c) {
        return Base64.getEncoder()
                .encodeToString(ByteBuffer.allocate(4).putInt((int) crc32c).array());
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
