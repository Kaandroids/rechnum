package de.rechnum.invoice;

import java.util.UUID;

/**
 * Published in the transaction in which a document's invoice was recorded, by a run or a person entering it, judged
 * again with a person's corrections, continued despite its doubts (ADR 0061), checked, or its check taken back. The
 * account assignment decides from the invoice as it then stands whether to start, start again or stop (ADR 0053, 0056).
 */
public record InvoiceChanged(UUID organizationId, UUID documentId) {}
