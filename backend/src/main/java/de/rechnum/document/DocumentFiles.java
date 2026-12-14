package de.rechnum.document;

import com.google.cloud.storage.BlobId;
import com.google.cloud.storage.BlobInfo;
import com.google.cloud.storage.Storage;
import de.rechnum.RechnumProperties;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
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
public class DocumentFiles {

    static final int UPLOAD_CHUNK_BYTES = 1024 * 1024;

    private final Storage storage;
    private final String bucket;

    DocumentFiles(Storage storage, RechnumProperties properties) {
        this.storage = storage;
        this.bucket = properties.documents().bucket();
    }

    /**
     * Stores a document's file as it arrives, before its row is committed, and without a retention: a document is
     * locked only when it is released (ADR 0034). The hash is taken while the bytes pass, and Cloud Storage's own
     * checksum of the stored object is compared with them, so the hash recorded in the audit log is that of the file
     * kept.
     */
    StoredFile store(UUID organizationId, UUID documentId, InputStream content, String mediaType) throws IOException {
        var blob = BlobInfo.newBuilder(bucket, objectName(organizationId, documentId))
                .setContentType(mediaType)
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
            // Without a row the file is removed by its upload task (DocumentFileTasks, ADR 0030).
            throw new IOException("The stored file differs from the one received: " + blob.getName());
        }
        return new StoredFile(size, HexFormat.of().formatHex(sha256.digest()));
    }

    /**
     * Locks the file of a released document until the end of its period: nobody can delete it or shorten the period
     * after that, rechnum included (ADR 0034). The time comes from {@link RetentionPeriod#end} only, so a wrong date
     * never locks a file for longer than its period.
     */
    void lock(UUID organizationId, UUID documentId, Instant until) {
        storage.update(BlobInfo.newBuilder(bucket, objectName(organizationId, documentId))
                .setRetention(BlobInfo.Retention.newBuilder()
                        .setMode(BlobInfo.Retention.Mode.LOCKED)
                        .setRetainUntilTime(until.atOffset(ZoneOffset.UTC))
                        .build())
                .build());
    }

    private static String base64BigEndian(long crc32c) {
        return Base64.getEncoder()
                .encodeToString(ByteBuffer.allocate(4).putInt((int) crc32c).array());
    }

    /**
     * The file as it was stored, read as it is sent on; it never changes after it was stored. Looked up first, so a
     * missing file fails before anything is answered, not halfway through a download. The one thing other modules do
     * with a file: the analysis reads it (ADR 0040).
     */
    public InputStream open(UUID organizationId, UUID documentId) {
        var blob = storage.get(BlobId.of(bucket, objectName(organizationId, documentId)));
        if (blob == null) {
            throw new IllegalStateException("No file for document " + documentId);
        }
        return Channels.newInputStream(blob.reader());
    }

    /**
     * The whole file, for the analysis, whose steps each work on all of it (ADR 0040). At most the 20 MB a document may
     * have (ADR 0031).
     *
     * @throws UncheckedIOException if Cloud Storage does not give it, which may pass
     */
    public byte[] read(UUID organizationId, UUID documentId) {
        try (var content = open(organizationId, documentId)) {
            return content.readAllBytes();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /**
     * Deletes the file of a document deleted for good. Only a file without a retention can be deleted (ADR 0034); a
     * file already gone counts as deleted.
     */
    void delete(UUID organizationId, UUID documentId) {
        storage.delete(BlobId.of(bucket, objectName(organizationId, documentId)));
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
