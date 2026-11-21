package de.rechnum.document;

import java.util.UUID;

/**
 * Published in the transaction in which a document is no longer in doubt as an exact copy: a person kept it as a
 * document of its own, or the file it was compared with was deleted for good.
 *
 * @param inTrash whether the document is in the trash meanwhile
 */
public record DocumentDoubtCleared(UUID organizationId, UUID documentId, boolean inTrash) {}
