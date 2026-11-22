/**
 * Invoices (ADR 0039): what a document became once the analysis read it as one. An invoice belongs to its document,
 * holds each value as printed and as data with the evidence for it, and says whether it needs a person's action (ADR
 * 0041). The analysis records invoices through {@link de.rechnum.invoice.Invoices}; it is the only way one comes to be.
 * Its lists read the documents' arrival, trash and file name through the view the document module publishes (ADR 0044).
 */
package de.rechnum.invoice;
