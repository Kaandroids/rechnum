package de.rechnum.identity;

import de.rechnum.RechnumProperties;
import de.rechnum.identity.IdentityMailEvents.AlreadyRegisteredMailRequested;
import de.rechnum.identity.IdentityMailEvents.PasswordChangedMailRequested;
import de.rechnum.identity.IdentityMailEvents.PasswordResetLinkRequested;
import de.rechnum.identity.IdentityMailEvents.RegistrationLinkRequested;
import java.util.Locale;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.MessageSource;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.mail.MailException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.web.util.UriComponentsBuilder;

@Component
class IdentityMailer {

    private static final Logger log = LoggerFactory.getLogger(IdentityMailer.class);

    // TODO(#29): use the recipient's preferred language once emails are translated.
    private static final Locale LOCALE = Locale.GERMAN;

    private final JavaMailSender mailSender;
    private final MessageSource messages;
    private final RechnumProperties properties;

    IdentityMailer(JavaMailSender mailSender, MessageSource messages, RechnumProperties properties) {
        this.mailSender = mailSender;
        this.messages = messages;
        this.properties = properties;
    }

    @Async
    @TransactionalEventListener
    void on(RegistrationLinkRequested event) {
        var link = UriComponentsBuilder.fromUri(properties.frontendUrl())
                .path("/complete-registration")
                .queryParam("token", event.token())
                .toUriString();
        send(event.reference(), event.email(), "mail.registration", link);
    }

    @Async
    @TransactionalEventListener
    void on(AlreadyRegisteredMailRequested event) {
        send(event.reference(), event.email(), "mail.already-registered");
    }

    @Async
    @TransactionalEventListener
    void on(PasswordResetLinkRequested event) {
        var link = UriComponentsBuilder.fromUri(properties.frontendUrl())
                .path("/reset-password")
                .queryParam("token", event.token())
                .toUriString();
        send(event.reference(), event.email(), "mail.password-reset", link);
    }

    @Async
    @TransactionalEventListener
    void on(PasswordChangedMailRequested event) {
        send(event.reference(), event.email(), "mail.password-changed");
    }

    private void send(UUID reference, String to, String messageKey, Object... args) {
        var message = new SimpleMailMessage();
        message.setFrom(properties.mail().from());
        message.setTo(to);
        message.setSubject(messages.getMessage(messageKey + ".subject", null, LOCALE));
        message.setText(messages.getMessage(messageKey + ".body", args, LOCALE));
        try {
            mailSender.send(message);
        } catch (MailException e) {
            // Users can request a new link; the password change notice is best effort. Only the
            // exception types are logged: SMTP errors quote the rejected recipient, and email
            // addresses stay out of the logs (GDPR).
            log.error(
                    "Could not send {} email (reference {}): {} caused by {}",
                    messageKey,
                    reference,
                    e.getClass().getName(),
                    NestedExceptionUtils.getMostSpecificCause(e).getClass().getName());
        }
    }
}
