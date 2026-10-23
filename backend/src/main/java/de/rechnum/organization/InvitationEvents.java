package de.rechnum.organization;

import java.util.UUID;

// Emails are sent only after the transaction that requested them has committed.
final class InvitationEvents {

    private InvitationEvents() {}

    record InvitationMailRequested(UUID reference, String email, String organizationName, Role role, String token) {}
}
