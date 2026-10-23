package de.rechnum.identity;

import de.rechnum.identity.IdentityMailEvents.AlreadyRegisteredMailRequested;
import de.rechnum.identity.IdentityMailEvents.PasswordChangedMailRequested;
import de.rechnum.identity.IdentityMailEvents.PasswordResetLinkRequested;
import de.rechnum.identity.IdentityMailEvents.RegistrationLinkRequested;
import de.rechnum.mail.Mails;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

@Component
class IdentityMailer {

    private final Mails mails;

    IdentityMailer(Mails mails) {
        this.mails = mails;
    }

    @Async
    @TransactionalEventListener
    void on(RegistrationLinkRequested event) {
        mails.send(
                event.reference(),
                event.email(),
                "mail.registration",
                mails.link("/complete-registration", event.token()));
    }

    @Async
    @TransactionalEventListener
    void on(AlreadyRegisteredMailRequested event) {
        mails.send(event.reference(), event.email(), "mail.already-registered");
    }

    @Async
    @TransactionalEventListener
    void on(PasswordResetLinkRequested event) {
        mails.send(
                event.reference(), event.email(), "mail.password-reset", mails.link("/reset-password", event.token()));
    }

    // Users can request a new link; the password change notice is best effort.
    @Async
    @TransactionalEventListener
    void on(PasswordChangedMailRequested event) {
        mails.send(event.reference(), event.email(), "mail.password-changed");
    }
}
