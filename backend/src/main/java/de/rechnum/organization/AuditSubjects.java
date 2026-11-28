package de.rechnum.organization;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * Names the invoices and documents the audit log's entries are about, as they are now (ADR 0059). Declared here and
 * implemented by the module that owns invoices and documents, which depends on this one and not the other way round.
 *
 * <p>Read live with each page and never written into the log: what an invoice says is personal data that goes with its
 * document (GDPR Art. 17, ADR 0042), while the log can never be changed (GoBD). A thing that no longer exists, such as
 * a document deleted for good, is not among the answers.
 */
public interface AuditSubjects {

    /** The invoices among these ids that still exist, by their id. In the given organization. */
    Map<UUID, Subject> ofInvoices(UUID organizationId, Set<UUID> invoiceIds);

    /** The documents among these ids that still exist, in the trash too, by their id. In the given organization. */
    Map<UUID, Subject> ofDocuments(UUID organizationId, Set<UUID> documentIds);

    /**
     * What an entry is about.
     *
     * @param invoiceId the invoice; for a document, the invoice read from it, if any
     * @param documentId the document; for an invoice, the one it was read from
     * @param sender the sender's name as printed
     * @param number the invoice's number as printed
     * @param fileName the document's file name
     */
    @Schema(name = "AuditSubject")
    record Subject(
            @Schema(
                    types = {"string", "null"},
                    format = "uuid")
            @Nullable
            UUID invoiceId,

            @Schema(
                    types = {"string", "null"},
                    format = "uuid")
            @Nullable
            UUID documentId,

            @Schema(types = {"string", "null"}) @Nullable String sender,
            @Schema(types = {"string", "null"}) @Nullable String number,
            @Schema(types = {"string", "null"}) @Nullable String fileName) {}
}
