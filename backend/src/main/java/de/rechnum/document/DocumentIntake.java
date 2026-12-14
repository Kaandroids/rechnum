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
import java.util.Set;
import java.util.UUID;
import javax.xml.namespace.QName;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

/** Takes documents in by upload: PDFs and e-invoices as XML files (ADR 0031, ADR 0069). */
@Service
class DocumentIntake {

    private static final byte[] PDF_HEADER = "%PDF-".getBytes(StandardCharsets.US_ASCII);

    // The first elements of an e-invoice: an invoice or a credit note in UBL, or a CII invoice (ADR 0069).
    private static final Set<QName> E_INVOICES = Set.of(
            new QName("urn:oasis:names:specification:ubl:schema:xsd:Invoice-2", "Invoice"),
            new QName("urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2", "CreditNote"),
            new QName("urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100", "CrossIndustryInvoice"));

    // 20 MB (ADR 0031). The servlet stops a larger request before it is read (spring.servlet.multipart); this check
    // holds whatever reaches the code.
    static final long MAX_BYTES = 20L * 1024 * 1024;

    // As the documents table allows; longer names are cut, not refused.
    private static final int MAX_FILE_NAME = 255;

    private final DocumentFiles files;
    private final DocumentRepository documents;
    private final CurrentMember member;
    private final Duplicates duplicates;
    private final DocumentFileTasks tasks;
    private final RateLimiter rateLimiter;
    private final TransactionTemplate transaction;
    private final ApplicationEventPublisher events;
    private final Clock clock;

    DocumentIntake(
            DocumentFiles files,
            DocumentRepository documents,
            CurrentMember member,
            Duplicates duplicates,
            DocumentFileTasks tasks,
            RateLimiter rateLimiter,
            TransactionTemplate transaction,
            ApplicationEventPublisher events,
            Clock clock) {
        this.files = files;
        this.documents = documents;
        this.member = member;
        this.duplicates = duplicates;
        this.tasks = tasks;
        this.rateLimiter = rateLimiter;
        this.transaction = transaction;
        this.events = events;
        this.clock = clock;
    }

    /**
     * Stores the file, then commits its row with the audit entry (ADR 0030, ADR 0034): a file whose row is never
     * committed is removed later by its upload task, never a row left without its file.
     */
    DocumentResponse upload(UUID userId, MultipartFile file) throws IOException {
        if (file.getSize() > MAX_BYTES) {
            throw new DocumentTooLargeException(MAX_BYTES);
        }
        try (var content = new BufferedInputStream(file.getInputStream())) {
            // What the file is, from its content, whatever type or name the browser declares (ADR 0031). Checked
            // before the limits, so a file refused here costs none of them, an empty one included.
            var kind = kind(content);

            var organizationId = member.organizationId();
            rateLimiter.consume(DocumentRateLimits.UPLOADS_PER_MEMBER, userId + ":" + organizationId);
            rateLimiter.consume(DocumentRateLimits.UPLOADS_PER_ORGANIZATION, organizationId.toString());
            rateLimiter.consume(DocumentRateLimits.BYTES_PER_ORGANIZATION, organizationId.toString(), file.getSize());

            var id = UUID.randomUUID();
            tasks.uploading(organizationId, id);
            var stored = files.store(organizationId, id, content, kind.mediaType());
            var fileName = fileName(file.getOriginalFilename(), kind);
            return transaction.execute(status -> {
                tasks.uploaded(id);
                var original = duplicates.lockAndFindOriginal(organizationId, stored.sha256(), id);
                var document = documents.saveAndFlush(new Document(
                        id, fileName, kind, stored.size(), stored.sha256(), userId, clock.instant(), original));
                var recorded = new LinkedHashMap<String, Object>();
                recorded.put("fileName", fileName);
                recorded.put("kind", kind);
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
                events.publishEvent(new DocumentTakenIn(organizationId, id, original != null));
                return DocumentResponse.of(document);
            });
        }
    }

    /**
     * A PDF begins with its header; an e-invoice as XML with its first element, which the hardened parser reads and no
     * further (ADR 0069). The stream is left where it began, to be stored whole.
     */
    private static DocumentKind kind(BufferedInputStream content) throws IOException {
        content.mark(HardenedXml.FIRST_ELEMENT_WITHIN);
        boolean pdf = Arrays.equals(content.readNBytes(PDF_HEADER.length), PDF_HEADER);
        content.reset();
        if (pdf) {
            return DocumentKind.PDF;
        }
        var first = HardenedXml.firstElement(content);
        content.reset();
        if (first.isPresent() && E_INVOICES.contains(first.get().name())) {
            return DocumentKind.XML;
        }
        // "No invoice" only to a file that says it is XML: a saved web page named Rechnung.pdf is no XML to its owner.
        throw new NotTakenInException(
                first.isPresent() && first.get().declared()
                        ? NotTakenInException.Reason.NOT_AN_INVOICE
                        : NotTakenInException.Reason.UNSUPPORTED_TYPE);
    }

    /**
     * The name as people know the file, shown back to them and never used to store it: without a path some browsers
     * send along, without control and format characters, at most {@value MAX_FILE_NAME} characters. Format characters
     * such as a right-to-left override would show "Rechnung[U+202E]fdp.bat" as "Rechnungtab.pdf".
     */
    static String fileName(@Nullable String original, DocumentKind kind) {
        var name = original == null ? "" : original;
        name = name.substring(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
        var kept = new StringBuilder();
        name.codePoints()
                .filter(c -> !Character.isISOControl(c) && Character.getType(c) != Character.FORMAT)
                .limit(MAX_FILE_NAME)
                .forEach(kept::appendCodePoint);
        var cleaned = kept.toString().strip();
        return cleaned.isEmpty() ? "document" + kind.extension() : cleaned;
    }
}
