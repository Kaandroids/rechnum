package de.rechnum.organization;

/** The role of a member in an organization. It belongs to the membership, never to the user (ADR 0007). */
enum Role {
    OWNER,
    ADMIN,
    ACCOUNTANT,
    VIEWER
}
