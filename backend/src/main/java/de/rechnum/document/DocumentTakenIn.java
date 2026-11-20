package de.rechnum.document;

import java.util.UUID;

/**
 * A document was taken in. Published inside the transaction that commits its row, so what listens to it happens with
 * the document or not at all.
 *
 * @param exactCopy whether the file's bytes are those of another document of the organization (ADR 0031)
 */
public record DocumentTakenIn(UUID organizationId, UUID documentId, boolean exactCopy) {}
