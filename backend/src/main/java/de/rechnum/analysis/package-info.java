/**
 * The analysis of documents (ADR 0039): each document taken in gets a run of ordered steps, worked outside requests. A
 * step records what it gave, so a run can be followed afterwards and goes on where it stopped. The module learns of
 * documents through {@link de.rechnum.document.DocumentTakenIn}.
 */
package de.rechnum.analysis;
