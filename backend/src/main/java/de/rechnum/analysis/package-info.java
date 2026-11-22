/**
 * The analysis of documents (ADR 0039): each document taken in gets a run of ordered steps, worked outside requests. A
 * step records what it gave, so a run can be followed afterwards and goes on where it stopped. The module learns of
 * documents through the events the document module publishes when one is taken in, discarded, restored or no longer in
 * doubt, and reads a document's file and where it stands through that module's public API. A run that passes the gate
 * records the document's invoice through the invoice module.
 */
package de.rechnum.analysis;
