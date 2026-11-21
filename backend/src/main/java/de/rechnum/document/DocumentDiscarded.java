package de.rechnum.document;

import java.util.UUID;

/** Published in the transaction that puts a document in the trash, for the modules that work on documents. */
public record DocumentDiscarded(UUID organizationId, UUID documentId) {}
