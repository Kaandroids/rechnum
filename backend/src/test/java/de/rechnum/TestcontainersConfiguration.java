package de.rechnum;

import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.test.context.DynamicPropertyRegistrar;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

@TestConfiguration(proxyBeanMethods = false)
public class TestcontainersConfiguration {

    @Bean
    @ServiceConnection
    PostgreSQLContainer postgresContainer() {
        return new PostgreSQLContainer(DockerImageName.parse("postgres:18.6-alpine"));
    }

    @Bean
    @ServiceConnection(name = "redis")
    GenericContainer<?> redisContainer() {
        return new GenericContainer<>(DockerImageName.parse("redis:8.10.2-alpine")).withExposedPorts(6379);
    }

    @Bean
    GenericContainer<?> mailpitContainer() {
        return new GenericContainer<>(DockerImageName.parse("axllent/mailpit:v1.31.6"))
                .withExposedPorts(Mailpit.SMTP_PORT, Mailpit.API_PORT);
    }

    // Mailpit has no service connection, and the mail auto-configuration checks spring.mail.host
    // before dynamic properties exist, so the sender is defined here.
    @Bean
    JavaMailSender mailSender(GenericContainer<?> mailpitContainer) {
        var sender = new JavaMailSenderImpl();
        sender.setHost(mailpitContainer.getHost());
        sender.setPort(mailpitContainer.getMappedPort(Mailpit.SMTP_PORT));
        return sender;
    }

    // The rechnum settings have no defaults (ADR 0005).
    @Bean
    DynamicPropertyRegistrar rechnumProperties() {
        return registry -> {
            registry.add("rechnum.frontend-url", () -> "http://localhost:4200");
            registry.add("rechnum.mail.from", () -> "rechnum <no-reply@rechnum.test>");
            registry.add("rechnum.jwt.secret", () -> "dGVzdC1vbmx5LWp3dC1zZWNyZXQtd2l0aC0yNTYtYml0cw==");
            registry.add("rechnum.rate-limit.key", () -> "7ebbqrOkPIvsfBHfJEFDnoFDHuQKgVBeDeSVbjkZQ8U=");
        };
    }

    @Bean
    Mailpit mailpit(GenericContainer<?> mailpitContainer) {
        return new Mailpit(mailpitContainer);
    }
}
