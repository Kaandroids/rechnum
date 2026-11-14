package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import com.jayway.jsonpath.JsonPath;
import de.rechnum.TestClientAddresses;
import de.rechnum.TestcontainersConfiguration;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestClientAddresses.class})
class LoginIntegrationTest {

    private static final String PASSWORD = "correct horse battery staple";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private UserRepository users;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private JwtDecoder jwtDecoder;

    @Test
    void loginIssuesAccessTokenForANewSession() throws Exception {
        var user = createUser();

        var result = login(user.getEmail(), PASSWORD);

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(result).bodyJson().extractingPath("$.status").isEqualTo("AUTHENTICATED");
        assertThat(result).bodyJson().extractingPath("$.expiresIn").isEqualTo(900);

        var jwt = jwtDecoder.decode(accessTokenFrom(result));
        assertThat(jwt.getSubject()).isEqualTo(user.getId().toString());
        assertThat(jwt.getId()).isNotBlank();
        assertThat(Duration.between(jwt.getIssuedAt(), jwt.getExpiresAt())).isEqualTo(Duration.ofMinutes(15));

        var sessionExpiresAt = jdbc.sql("select expires_at from sessions where id = ?::uuid and user_id = ?")
                .params(jwt.getClaimAsString("sid"), user.getId())
                .query(OffsetDateTime.class)
                .single();
        assertThat(sessionExpiresAt.toInstant())
                .isCloseTo(Instant.now().plus(Duration.ofDays(30)), within(1, ChronoUnit.MINUTES));
    }

    @Test
    void loginSetsARefreshCookieThatScriptsCannotRead() throws Exception {
        var user = createUser();

        var result = login(user.getEmail(), PASSWORD);

        var cookie = result.getResponse().getHeader(HttpHeaders.SET_COOKIE);
        assertThat(cookie)
                .startsWith("__Secure-refresh_token=")
                .contains("Path=/api/auth/refresh", "HttpOnly", "Secure", "SameSite=Strict");
        assertThat(maxAgeOf(cookie)).isCloseTo(Duration.ofDays(14).toSeconds(), within(60L));

        var refreshToken = cookie.substring(cookie.indexOf('=') + 1, cookie.indexOf(';'));
        var storedForSession = jdbc.sql("select session_id from refresh_tokens where token_hash = ?")
                .param(SecureTokens.hash(refreshToken))
                .query(UUID.class)
                .single();
        assertThat(storedForSession.toString())
                .isEqualTo(jwtDecoder.decode(accessTokenFrom(result)).getClaimAsString("sid"));
    }

    @Test
    void emailIsCaseInsensitive() {
        var user = createUser();

        assertThat(login(user.getEmail().toUpperCase(), PASSWORD)).hasStatus(HttpStatus.OK);
    }

    @Test
    void wrongPasswordsAndUnknownEmailsGetTheSameAnswer() throws Exception {
        var user = createUser();

        var wrongPassword = login(user.getEmail(), "wrong password, but long");
        var unknownEmail = login(uniqueEmail(), PASSWORD);

        assertThat(wrongPassword).hasStatus(HttpStatus.UNAUTHORIZED);
        assertThat(unknownEmail).hasStatus(HttpStatus.UNAUTHORIZED);
        assertThat(wrongPassword.getResponse().getContentAsString())
                .isEqualTo(unknownEmail.getResponse().getContentAsString());
        assertThat(wrongPassword.getResponse().getHeader(HttpHeaders.SET_COOKIE))
                .isNull();
        assertThat(sessionCount(user.getId())).isZero();
    }

    @Test
    void accessTokenAuthenticatesApiRequests() throws Exception {
        var accessToken = accessTokenFrom(login(createUser().getEmail(), PASSWORD));

        // No endpoint needs a login yet: 404 instead of 401 shows the token was accepted.
        assertThat(mvc.get().uri("/api/unknown")).hasStatus(HttpStatus.UNAUTHORIZED);
        assertThat(mvc.get().uri("/api/unknown").header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken))
                .hasStatus(HttpStatus.NOT_FOUND);
    }

    @Test
    void tamperedAccessTokensAreRejected() throws Exception {
        var accessToken = accessTokenFrom(login(createUser().getEmail(), PASSWORD));
        var parts = accessToken.split("\\.");
        var otherUser = Base64.getUrlEncoder().withoutPadding().encodeToString("{\"sub\":\"someone-else\"}".getBytes());

        assertThat(mvc.get()
                        .uri("/api/unknown")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + parts[0] + "." + otherUser + "." + parts[2]))
                .hasStatus(HttpStatus.UNAUTHORIZED);
    }

    private User createUser() {
        return users.save(new User(uniqueEmail(), passwordEncoder.encode(PASSWORD), PersonName.NONE));
    }

    private MvcTestResult login(String email, String password) {
        return mvc.post()
                .uri("/api/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email": "%s", "password": "%s"}""".formatted(email, password))
                .exchange();
    }

    private static String accessTokenFrom(MvcTestResult result) throws Exception {
        return JsonPath.read(result.getResponse().getContentAsString(), "$.accessToken");
    }

    private static long maxAgeOf(String cookie) {
        var start = cookie.indexOf("Max-Age=") + "Max-Age=".length();
        var end = cookie.indexOf(';', start);
        return Long.parseLong(cookie.substring(start, end < 0 ? cookie.length() : end));
    }

    private int sessionCount(UUID userId) {
        return jdbc.sql("select count(*) from sessions where user_id = ?")
                .param(userId)
                .query(Integer.class)
                .single();
    }

    private static String uniqueEmail() {
        return "user-" + UUID.randomUUID() + "@example.com";
    }
}
