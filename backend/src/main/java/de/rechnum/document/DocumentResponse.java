package de.rechnum.document;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * A document as its organization sees it.
 *
 * @param duplicateOf the document this one was found to be an exact copy of; in doubt while the state is
 *     {@code NEEDS_ATTENTION}, and kept as the record once a person keeps it as a document of its own
 * @param discardedAt when it was put in the trash
 * @param actionReason why the analysis stopped it and a person has to act on it (ADR 0043); null if nothing does
 */
record DocumentResponse(
        UUID id,
        String fileName,
        long size,
        Instant uploadedAt,
        DocumentState state,

        @Schema(
                types = {"string", "null"},
                format = "uuid")
        @Nullable
        UUID duplicateOf,

        @Schema(
                types = {"string", "null"},
                format = "date-time")
        @Nullable
        Instant discardedAt,

        @Schema(types = {"string", "null"}) @Nullable DocumentActionReason actionReason) {

    static DocumentResponse of(Document document) {
        return new DocumentResponse(
                document.getId(),
                document.getFileName(),
                document.getSizeBytes(),
                document.getUploadedAt(),
                document.getState(),
                document.getDuplicateOf(),
                document.getDiscardedAt(),
                document.getActionReason());
    }
}
