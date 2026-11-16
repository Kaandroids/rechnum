package de.rechnum.document;

import de.rechnum.audit.AuditEvent;
import de.rechnum.organization.CurrentMember;
import de.rechnum.ratelimit.RateLimiter;
import java.io.BufferedInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

/** Takes documents in by upload (ADR 0031). */
@Service
class DocumentIntake {

    private static final byte[] PDF_HEADER = "%PDF-".getBytes(StandardCharsets.US_ASCII);

    // 20 MB (ADR 0031). The servlet stops a larger request before it is read (spring.servlet.multipart); this check
    // holds whatever reaches the code.
    static final long MAX_BYTES = 20L * 1024 * 1024;

    // As the documents table allows; longer names are cut, not refused.
    private static final int MAX_FILE_NAME = 255;

    private final DocumentFiles files;
    private final DocumentRepository documents;
    private final CurrentMember member;
    private final JdbcClient jdbc;
    private final RateLimiter rateLimiter;
    private final TransactionTemplate transaction;
    private final ApplicationEventPublisher events;
    private final Clock clock;

    DocumentIntake(
            DocumentFiles files,
            DocumentRepository documents,
            CurrentMember member,
            JdbcClient jdbc,
            RateLimiter rateLimiter,
            TransactionTemplate transaction,
            ApplicationEventPublisher events,
            Clock clock) {
        this.files = files;
        this.documents = documents;
        this.member = member;
        this.jdbc = jdbc;
        this.rateLimiter = rateLimiter;
        this.transaction = transaction;
        this.events = events;
        this.clock = clock;
    }

    /**
     * Stores the file, then commits its row with the audit entry (ADR 0034): a file whose row is never committed is
     * removed later, never a row left without its file.
     */
    DocumentResponse upload(UUID userId, MultipartFile file) throws IOException {
        if (file.getSize() > MAX_BYTES) {
            throw new DocumentTooLargeException(MAX_BYTES);
        }
        try (var content = new BufferedInputStream(file.getInputStream())) {
            // A PDF begins so, whatever type or name the browser declares (ADR 0031). Checked before the limits, so a
            // file refused here costs none of them, an empty one included.
            content.mark(PDF_HEADER.length);
            if (!Arrays.equals(content.readNBytes(PDF_HEADER.length), PDF_HEADER)) {
                throw new NotAPdfException();
            }
            content.reset();

            var organizationId = member.organizationId();
            rateLimiter.consume(DocumentRateLimits.UPLOADS_PER_MEMBER, userId + ":" + organizationId);
            rateLimiter.consume(DocumentRateLimits.UPLOADS_PER_ORGANIZATION, organizationId.toString());
            rateLimiter.consume(DocumentRateLimits.BYTES_PER_ORGANIZATION, organizationId.toString(), file.getSize());

            var id = UUID.randomUUID();
            var stored = files.store(organizationId, id, content);
            var fileName = fileName(file.getOriginalFilename());
            return transaction.execute(status -> {
                // Held until the commit, so two uploads of the same file at once cannot both miss the other (ADR 0031).
                // Per file, not the organization's audit lock: that is taken last, after the rows (AuditLog), and only
                // copies of one file wait for each other.
                jdbc.sql("select pg_advisory_xact_lock(hashtextextended('document:' || ? || ':' || ?, 0))")
                        .params(organizationId.toString(), stored.sha256())
                        .query()
                        .singleValue();
                var original = documents
                        .findFirstBySha256AndDiscardedAtIsNullOrderByUploadedAt(stored.sha256())
                        .map(Document::getId)
                        .orElse(null);
                var document = documents.saveAndFlush(
                        new Document(id, fileName, stored.size(), stored.sha256(), userId, clock.instant(), original));
                var recorded = new LinkedHashMap<String, Object>();
                recorded.put("fileName", fileName);
                recorded.put("size", stored.size());
                recorded.put("sha256", stored.sha256());
                if (original != null) {
                    recorded.put("duplicateOf", original);
                }
                events.publishEvent(new AuditEvent(
                        organizationId,
                        userId,
                        member.role(),
                        "document.uploaded",
                        new AuditEvent.Target("document", id),
                        null,
                        recorded));
                return DocumentResponse.of(document);
            });
        }
    }

    /**
     * The name as people know the file, shown back to them and never used to store it: without a path some browsers
     * send along, without control and format characters, at most {@value MAX_FILE_NAME} characters. Format characters
     * such as a right-to-left override would show "Rechnung[U+202E]fdp.bat" as "Rechnungtab.pdf".
     */
    static String fileName(@Nullable String original) {
        var name = original == null ? "" : original;
        name = name.substring(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
        var kept = new StringBuilder();
        name.codePoints()
                .filter(c -> !Character.isISOControl(c) && Character.getType(c) != Character.FORMAT)
                .limit(MAX_FILE_NAME)
                .forEach(kept::appendCodePoint);
        var cleaned = kept.toString().strip();
        return cleaned.isEmpty() ? "document.pdf" : cleaned;
    }
}
