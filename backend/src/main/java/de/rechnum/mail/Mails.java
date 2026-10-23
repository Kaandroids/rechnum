package de.rechnum.mail;

import de.rechnum.RechnumProperties;
import java.util.Locale;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.MessageSource;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.mail.MailException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Component;
import org.springframework.web.util.UriComponentsBuilder;

/** Sends the emails of {@code messages.properties} and builds the frontend links in them. */
@Component
public class Mails {

    private static final Logger log = LoggerFactory.getLogger(Mails.class);

    // TODO(#29): use the recipient's preferred language once emails are translated.
    private static final Locale LOCALE = Locale.GERMAN;

    private final JavaMailSender mailSender;
    private final MessageSource messages;
    private final RechnumProperties properties;

    Mails(JavaMailSender mailSender, MessageSource messages, RechnumProperties properties) {
        this.mailSender = mailSender;
        this.messages = messages;
        this.properties = properties;
    }

    /** A link to a page of the frontend that carries a token. */
    public String link(String path, String token) {
        return UriComponentsBuilder.fromUri(properties.frontendUrl())
                .path(path)
                .queryParam("token", token)
                .toUriString();
    }

    /** The text of a message in the language of the emails, for arguments that are messages themselves. */
    public String message(String key) {
        return messages.getMessage(key, null, LOCALE);
    }

    /**
     * Sends the email {@code messageKey}, with its {@code .subject} and its {@code .body} filled with {@code args}.
     * Failures are logged with the reference, never the address, and not rethrown: users can ask for a new email.
     */
    public void send(UUID reference, String to, String messageKey, Object... args) {
        var message = new SimpleMailMessage();
        message.setFrom(properties.mail().from());
        message.setTo(to);
        message.setSubject(messages.getMessage(messageKey + ".subject", args, LOCALE));
        message.setText(messages.getMessage(messageKey + ".body", args, LOCALE));
        try {
            mailSender.send(message);
        } catch (MailException e) {
            // Only the exception types are logged: SMTP errors quote the rejected recipient, and
            // email addresses stay out of the logs (GDPR).
            log.error(
                    "Could not send {} email (reference {}): {} caused by {}",
                    messageKey,
                    reference,
                    e.getClass().getName(),
                    NestedExceptionUtils.getMostSpecificCause(e).getClass().getName());
        }
    }
}
