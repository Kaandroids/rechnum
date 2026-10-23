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
    /** Make members owners and remove owners. */
    MANAGE_OWNERS
}
