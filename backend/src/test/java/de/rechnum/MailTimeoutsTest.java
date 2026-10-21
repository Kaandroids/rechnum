package de.rechnum;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.bind.Bindable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.core.env.Environment;

// The tests send mail through their own JavaMailSender (TestcontainersConfiguration), so this
// checks the configured JavaMail properties instead.
@Import(TestcontainersConfiguration.class)
@SpringBootTest
class MailTimeoutsTest {

    @Autowired
    private Environment environment;

    @Test
    void smtpConnectionsTimeOut() {
        var properties = Binder.get(environment)
                .bind("spring.mail.properties", Bindable.mapOf(String.class, String.class))
                .get();

        assertThat(properties)
                .containsEntry("mail.smtp.connectiontimeout", "5000")
                .containsEntry("mail.smtp.timeout", "10000")
                .containsEntry("mail.smtp.writetimeout", "10000");
    }
}
