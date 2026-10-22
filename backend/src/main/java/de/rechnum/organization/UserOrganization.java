package de.rechnum.organization;

import java.util.UUID;

/** An organization as one of its members sees it, with the member's role there. */
record UserOrganization(UUID id, String name, Role role) {}
