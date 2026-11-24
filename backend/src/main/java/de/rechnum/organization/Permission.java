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
    MANAGE_OWNERS,
    /** See the organization's documents and their files (ADR 0031). */
    VIEW_DOCUMENTS,
    /**
     * Upload documents, discard them to the trash, restore them and keep a possible duplicate (ADR 0031), start a
     * failed analysis again, and correct what the analysis read (ADR 0045).
     */
    EDIT_DOCUMENTS,
    /**
     * Delete documents from the trash for good (ADR 0031): only owners and admins, since a booking voucher deleted by
     * mistake is the organization's loss under § 147 AO.
     */
    DELETE_DOCUMENTS
}
