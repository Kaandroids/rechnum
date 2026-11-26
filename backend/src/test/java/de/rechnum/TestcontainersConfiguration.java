package de.rechnum;

import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.test.context.DynamicPropertyRegistrar;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.MountableFile;

@TestConfiguration(proxyBeanMethods = false)
public class TestcontainersConfiguration {

    private static final String DOCUMENT_BUCKET = "rechnum-documents";

    // Same roles as in local development (ADR 0020). No service connection: it would connect as the
    // container's superuser, which bypasses row-level security.
    @Bean
    PostgreSQLContainer postgresContainer() {
        // PostgreSQL with pgvector (ADR 0054), by digest: Testcontainers knows it by its name only.
        return new PostgreSQLContainer(ComposeImages.of("postgres").asCompatibleSubstituteFor("postgres"))
                .withCopyFileToContainer(
                        MountableFile.forHostPath("../infra/postgres/create-roles.sql"),
                        "/docker-entrypoint-initdb.d/create-roles.sql");
    }

    @Bean
    DynamicPropertyRegistrar databaseRoles(PostgreSQLContainer postgresContainer) {
        return registry -> {
            registry.add("spring.datasource.url", postgresContainer::getJdbcUrl);
            registry.add("spring.datasource.username", () -> "rechnum_app");
            registry.add("spring.datasource.password", () -> "rechnum_app");
            registry.add("spring.flyway.user", () -> "rechnum_owner");
            registry.add("spring.flyway.password", () -> "rechnum_owner");
            // A tenant-owned table for TenantIsolationTest, until production has one.
            registry.add("spring.flyway.locations", () -> "classpath:db/migration,classpath:db/testmigration");
        };
    }

    @Bean
    Superuser superuser(PostgreSQLContainer postgresContainer) {
        return new Superuser(postgresContainer);
    }

    @Bean
    @ServiceConnection(name = "redis")
    GenericContainer<?> redisContainer() {
        return new GenericContainer<>(ComposeImages.of("redis")).withExposedPorts(6379);
    }

    @Bean
    GenericContainer<?> mailpitContainer() {
        return new GenericContainer<>(ComposeImages.of("mailpit"))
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

    // Cloud Storage for document originals (ADR 0030), with its bucket from the start, as in compose.yaml.
    @Bean
    GenericContainer<?> gcsContainer() {
        return new GenericContainer<>(ComposeImages.of("gcs"))
                .withCreateContainerCmdModifier(cmd -> cmd.withEntrypoint(
                        "sh",
                        "-c",
                        "mkdir -p /data/" + DOCUMENT_BUCKET
                                + " && exec /bin/fake-gcs-server -data /data -backend memory -scheme http -port 4443"))
                .withExposedPorts(4443);
    }

    // The rechnum settings have no defaults (ADR 0005).
    @Bean
    DynamicPropertyRegistrar rechnumProperties() {
        return registry -> {
            registry.add("rechnum.frontend-url", () -> "http://localhost:4200");
            // The analysis worker does not look by itself: every test context stays up and shares the database, so
            // one would take the runs another test is about to work. Tests call the worker.
            registry.add("rechnum.analysis.poll", () -> "PT24H");
            // Tests never call Google.
            registry.add("rechnum.analysis.model.provider", () -> "recorded");
            registry.add("rechnum.mail.from", () -> "rechnum <no-reply@rechnum.test>");
            registry.add("rechnum.jwt.secret", () -> "dGVzdC1vbmx5LWp3dC1zZWNyZXQtd2l0aC0yNTYtYml0cw==");
            registry.add("rechnum.rate-limit.key", () -> "7ebbqrOkPIvsfBHfJEFDnoFDHuQKgVBeDeSVbjkZQ8U=");
        };
    }

    @Bean
    DynamicPropertyRegistrar documentStorageSettings(GenericContainer<?> gcsContainer) {
        return registry -> {
            registry.add("rechnum.documents.bucket", () -> DOCUMENT_BUCKET);
            registry.add(
                    "rechnum.documents.storage-host",
                    () -> "http://" + gcsContainer.getHost() + ":" + gcsContainer.getMappedPort(4443));
        };
    }

    @Bean
    Mailpit mailpit(GenericContainer<?> mailpitContainer) {
        return new Mailpit(mailpitContainer);
    }
}
