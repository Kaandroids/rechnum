/**
 * The audit log (ADR 0004, ADR 0016). Other modules publish an {@link de.rechnum.audit.AuditEvent} inside the
 * transaction of the change it records; the entry is written in the same transaction, so there is no change without its
 * entry. The database chains the entries of each organization and keeps them append-only.
 */
package de.rechnum.audit;
