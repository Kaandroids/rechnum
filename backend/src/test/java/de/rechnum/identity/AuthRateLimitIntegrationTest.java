package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.TestClientAddresses;
import de.rechnum.TestcontainersConfiguration;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestClientAddresses.class})
class AuthRateLimitIntegrationTest {

    @Autowired
    private MockMvcTester mvc;

    @Test
    void loginIsLimitedPerIp() {
        var ip = uniqueIp();
        for (int i = 0; i < 50; i++) {
            assertThat(login(ip)).hasStatus(HttpStatus.UNAUTHORIZED);
        }

        var limited = login(ip);

        assertThat(limited).hasStatus(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(limited.getResponse().getHeader(HttpHeaders.RETRY_AFTER)).isNotBlank();
        assertThat(limited).hasContentType(MediaType.APPLICATION_PROBLEM_JSON);
        assertThat(login(uniqueIp())).hasStatus(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void registrationIsLimitedPerEmailAcrossIps() {
        var email = uniqueEmail();
        for (int i = 0; i < 3; i++) {
            assertThat(post("/api/auth/register", emailJson(email), uniqueIp())).hasStatus(HttpStatus.ACCEPTED);
        }

        assertThat(post("/api/auth/register", emailJson(email), uniqueIp())).hasStatus(HttpStatus.TOO_MANY_REQUESTS);
    }

    @Test
    void passwordResetRequestsAreLimitedPerEmailAcrossIps() {
        var email = uniqueEmail();
        for (int i = 0; i < 3; i++) {
            assertThat(post("/api/auth/request-password-reset", emailJson(email), uniqueIp()))
                    .hasStatus(HttpStatus.ACCEPTED);
        }

        assertThat(post("/api/auth/request-password-reset", emailJson(email), uniqueIp()))
                .hasStatus(HttpStatus.TOO_MANY_REQUESTS);
    }

    @Test
    void emailLimitsIgnoreCase() {
        var email = uniqueEmail();
        for (int i = 0; i < 3; i++) {
            post("/api/auth/register", emailJson(email), uniqueIp());
        }

        assertThat(post("/api/auth/register", emailJson(email.toUpperCase()), uniqueIp()))
                .hasStatus(HttpStatus.TOO_MANY_REQUESTS);
    }

    private MvcTestResult login(String ip) {
        return post("/api/auth/login", """
                {"email": "%s", "password": "wrong password, but long"}""".formatted(uniqueEmail()), ip);
    }

    private MvcTestResult post(String uri, String json, String ip) {
        return mvc.post()
                .uri(uri)
                .with(request -> {
                    request.setRemoteAddr(ip);
                    return request;
                })
                .contentType(MediaType.APPLICATION_JSON)
                .content(json)
                .exchange();
    }

    private static String emailJson(String email) {
        return """
                {"email": "%s"}""".formatted(email);
    }

    private static String uniqueIp() {
        var random = ThreadLocalRandom.current();
        return "192.168.%d.%d".formatted(random.nextInt(256), random.nextInt(256));
    }

    private static String uniqueEmail() {
        return "user-" + UUID.randomUUID() + "@example.com";
    }
}
