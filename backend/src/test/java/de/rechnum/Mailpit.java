package de.rechnum;

import static org.awaitility.Awaitility.await;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.web.client.RestClient;
import org.testcontainers.containers.GenericContainer;

/** Reads emails caught by the Mailpit test container through its HTTP API. */
public class Mailpit {

    static final int SMTP_PORT = 1025;
    static final int API_PORT = 8025;

    private static final ParameterizedTypeReference<Map<String, Object>> JSON = new ParameterizedTypeReference<>() {};

    private final RestClient api;

    Mailpit(GenericContainer<?> container) {
        this.api = RestClient.create("http://" + container.getHost() + ":" + container.getMappedPort(API_PORT));
    }

    /** Waits until {@code count} emails to the address have arrived and returns them, newest first. */
    public List<Email> awaitEmails(String to, int count) {
        return await().atMost(Duration.ofSeconds(10)).until(() -> emailsTo(to), emails -> emails.size() >= count);
    }

    /** The emails to the address that have arrived so far, newest first. */
    public List<Email> emails(String to) {
        return emailsTo(to);
    }

    public Email awaitLatestEmail(String to, int expectedCount) {
        return awaitEmails(to, expectedCount).getFirst();
    }

    @SuppressWarnings("unchecked")
    private List<Email> emailsTo(String to) {
        var result = api.get()
                .uri(uri -> uri.path("/api/v1/search")
                        .queryParam("query", "to:\"{to}\"")
                        .build(to))
                .retrieve()
                .body(JSON);
        var messages = (List<Map<String, Object>>) result.get("messages");
        return messages.stream().map(this::load).toList();
    }

    private Email load(Map<String, Object> summary) {
        var message = api.get()
                .uri("/api/v1/message/{id}", summary.get("ID"))
                .retrieve()
                .body(JSON);
        return new Email((String) message.get("Subject"), (String) message.get("Text"));
    }

    public record Email(String subject, String text) {}
}
