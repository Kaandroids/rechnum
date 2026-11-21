package de.rechnum.document;

import java.util.UUID;

/**
 * Published in the transaction that restores a document from the trash, for the modules that work on documents.
 *
 * @param exactCopy whether it is in doubt as an exact copy of another document
 */
public record DocumentRestored(UUID organizationId, UUID documentId, boolean exactCopy) {}
