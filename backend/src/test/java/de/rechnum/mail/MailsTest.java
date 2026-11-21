package de.rechnum.mail;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;

import de.rechnum.RechnumProperties;
import java.net.URI;
import java.util.Locale;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.support.StaticMessageSource;
import org.springframework.mail.MailSendException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;

@ExtendWith(OutputCaptureExtension.class)
class MailsTest {

    @Test
    void aFailedMailIsLoggedWithoutTheRecipientsAddress(CapturedOutput output) {
        var mailSender = mock(JavaMailSender.class);
        doThrow(new MailSendException("550 5.1.1 <anna@example.com>: Recipient address rejected"))
                .when(mailSender)
                .send(any(SimpleMailMessage.class));
        var messages = new StaticMessageSource();
        messages.addMessage("mail.password-changed.subject", Locale.GERMAN, "Passwort geändert");
        messages.addMessage("mail.password-changed.body", Locale.GERMAN, "Ihr Passwort wurde geändert.");
        var properties = new RechnumProperties(
                URI.create("http://localhost:4200"),
                new RechnumProperties.Mail("rechnum <no-reply@rechnum.local>"),
                new RechnumProperties.Jwt("unused"),
                new RechnumProperties.RateLimit("unused"),
                new RechnumProperties.Documents("unused", null),
                null);
        var mails = new Mails(mailSender, messages, properties);

        mails.send(UUID.randomUUID(), "anna@example.com", "mail.password-changed");

        assertThat(output)
                .contains("Could not send mail.password-changed email")
                .doesNotContain("anna@example.com");
    }
}
