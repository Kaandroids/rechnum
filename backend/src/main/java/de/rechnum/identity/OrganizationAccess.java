package de.rechnum.identity;

import java.util.UUID;

/**
 * Decides whether a user may act in an organization, before an access token for it is issued (ADR 0019). Implemented by
 * the module that grants access, so identity does not depend on it.
 */
public interface OrganizationAccess {

    boolean isGranted(UUID userId, UUID organizationId);
}
