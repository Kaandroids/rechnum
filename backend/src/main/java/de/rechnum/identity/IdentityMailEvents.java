package de.rechnum.identity;

import java.util.UUID;

/**
 * Emails are sent only after the transaction that requested them has committed. The reference is logged instead of the
 * address if sending fails, because the address is personal data.
 */
final class IdentityMailEvents {

    private IdentityMailEvents() {}

    record RegistrationLinkRequested(UUID reference, String email, String token) {}

    record AlreadyRegisteredMailRequested(UUID reference, String email) {}

    record PasswordResetLinkRequested(UUID reference, String email, String token) {}

    record PasswordChangedMailRequested(UUID reference, String email) {}
}
