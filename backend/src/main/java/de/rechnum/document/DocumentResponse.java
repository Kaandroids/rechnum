package de.rechnum.document;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * A document as its organization sees it.
 *
 * @param duplicateOf the document this one is an exact copy of, while that is in doubt
 * @param discardedAt when it was put in the trash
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
        Instant discardedAt) {

    static DocumentResponse of(Document document) {
        return new DocumentResponse(
                document.getId(),
                document.getFileName(),
                document.getSizeBytes(),
                document.getUploadedAt(),
                document.getState(),
                document.getDuplicateOf(),
                document.getDiscardedAt());
    }
}
