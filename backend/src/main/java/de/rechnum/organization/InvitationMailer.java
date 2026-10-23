package de.rechnum.organization;

import de.rechnum.mail.Mails;
import de.rechnum.organization.InvitationEvents.InvitationMailRequested;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

@Component
class InvitationMailer {

    private final Mails mails;

    InvitationMailer(Mails mails) {
        this.mails = mails;
    }

    // The organization's name is chosen by its members and goes into the subject: line breaks would let it add mail
    // headers.
    @Async
    @TransactionalEventListener
    void on(InvitationMailRequested event) {
        mails.send(
                event.reference(),
                event.email(),
                "mail.invitation",
                event.organizationName().replaceAll("\\p{Cntrl}", " "),
                mails.message("role." + event.role()),
                mails.link("/invitations", event.token()));
    }
}
