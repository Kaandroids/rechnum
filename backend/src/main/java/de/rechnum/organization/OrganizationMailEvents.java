package de.rechnum.organization;

import java.util.UUID;

// Emails are sent only after the transaction that requested them has committed. The reference is logged instead of the
// address if sending fails.
final class OrganizationMailEvents {

    private OrganizationMailEvents() {}

    record InvitationMailRequested(UUID reference, String email, String organizationName, Role role, String token) {}

    record InvitationDeclinedMailRequested(UUID reference, String email, String organizationName, String declinedBy) {}

    record OwnerDemotedMailRequested(
            UUID reference, String email, String organizationName, Role role, String changedBy) {}

    record OwnerRemovedMailRequested(UUID reference, String email, String organizationName, String removedBy) {}
}
