/**
 * Outgoing emails. Modules send them from listeners that run after the requesting transaction has committed, so no
 * email goes out for work that was rolled back.
 */
package de.rechnum.mail;
