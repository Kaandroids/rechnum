package de.rechnum.organization;

/**
 * What a member may do in an organization (ADR 0022). Endpoints check permissions, never roles; which role has which
 * permission is decided by {@link Role} alone.
 */
public enum Permission {
    /** See the organization and its members. */
    VIEW_ORGANIZATION,
    /** Change the organization's details. */
    UPDATE_ORGANIZATION,
    /** Invite members, change their roles and remove them, owners excepted. */
    MANAGE_MEMBERS,
    /** Read the organization's audit log, check its chain and export it (ADR 0024). */
    VIEW_AUDIT_LOG,
    /** Make members owners and remove owners. */
    MANAGE_OWNERS
}
