package de.rechnum.organization;

import de.rechnum.mail.Mails;
import de.rechnum.organization.OrganizationMailEvents.InvitationDeclinedMailRequested;
import de.rechnum.organization.OrganizationMailEvents.InvitationMailRequested;
import de.rechnum.organization.OrganizationMailEvents.OwnerDemotedMailRequested;
import de.rechnum.organization.OrganizationMailEvents.OwnerRemovedMailRequested;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

@Component
class OrganizationMailer {

    private final Mails mails;

    OrganizationMailer(Mails mails) {
        this.mails = mails;
    }

    @Async
    @TransactionalEventListener
    void on(InvitationMailRequested event) {
        mails.send(
                event.reference(),
                event.email(),
                "mail.invitation",
                inSubject(event.organizationName()),
                mails.message("role." + event.role()),
                mails.link("/invitations", event.token()));
    }

    @Async
    @TransactionalEventListener
    void on(InvitationDeclinedMailRequested event) {
        mails.send(
                event.reference(),
                event.email(),
                "mail.invitation-declined",
                inSubject(event.organizationName()),
                event.declinedBy());
    }

    @Async
    @TransactionalEventListener
    void on(OwnerDemotedMailRequested event) {
        mails.send(
                event.reference(),
                event.email(),
                "mail.owner-demoted",
                inSubject(event.organizationName()),
                mails.message("role." + event.role()),
                event.changedBy());
    }

    @Async
    @TransactionalEventListener
    void on(OwnerRemovedMailRequested event) {
        mails.send(
                event.reference(),
                event.email(),
                "mail.owner-removed",
                inSubject(event.organizationName()),
                event.removedBy());
    }

    // The organization's name is chosen by its members and goes into the subject: line breaks would let it add mail
    // headers.
    private static String inSubject(String organizationName) {
        return organizationName.replaceAll("\\p{Cntrl}", " ");
    }
}
