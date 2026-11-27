package de.rechnum.invoice;

import java.util.UUID;

/**
 * Published in the transaction in which an invoice was recorded, by a run or a person entering it, or judged again with
 * a person's corrections. The account assignment starts from it (ADR 0053).
 *
 * @param status as the invoice was judged now
 * @param positionsChanged whether its positions may be others than before: always for an invoice recorded, and for a
 *     correction of a position's part
 */
public record InvoiceJudged(
        UUID organizationId, UUID documentId, UUID invoiceId, InvoiceStatus status, boolean positionsChanged) {}
