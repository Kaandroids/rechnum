package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import de.rechnum.Mailpit;
import de.rechnum.TestClientAddresses;
import de.rechnum.TestcontainersConfiguration;
import jakarta.servlet.http.Cookie;
import java.util.UUID;
import java.util.regex.Pattern;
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
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestClientAddresses.class})
class PasswordResetIntegrationTest {

    private static final String OLD_PASSWORD = "correct horse battery staple";
    private static final String NEW_PASSWORD = "a completely new passphrase";
    private static final String RESET_SUBJECT = "Passwort für rechnum zurücksetzen";
    private static final String CHANGED_SUBJECT = "Ihr rechnum-Passwort wurde geändert";
    private static final Pattern TOKEN_IN_LINK =
            Pattern.compile("http://localhost:4200/reset-password\\?token=([A-Za-z0-9_-]+)");

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Mailpit mailpit;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private UserRepository users;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Test
    void resetLinkSetsANewPasswordAndNotifiesTheOwner() {
        var email = createUser();

        assertThat(requestReset(email.toUpperCase())).hasStatus(HttpStatus.ACCEPTED);
        var mail = mailpit.awaitLatestEmail(email, 1);
        assertThat(mail.subject()).isEqualTo(RESET_SUBJECT);

        assertThat(reset(tokenFrom(mail), NEW_PASSWORD)).hasStatus(HttpStatus.NO_CONTENT);

        assertThat(login(email, NEW_PASSWORD)).hasStatus(HttpStatus.OK);
        assertThat(login(email, OLD_PASSWORD)).hasStatus(HttpStatus.UNAUTHORIZED);
        assertThat(mailpit.awaitLatestEmail(email, 2).subject()).isEqualTo(CHANGED_SUBJECT);
    }

    @Test
    void resetEndsAllSessions() throws Exception {
        var email = createUser();
        var login = login(email, OLD_PASSWORD);
        var accessToken = (String) JsonPath.read(login.getResponse().getContentAsString(), "$.accessToken");
        var cookie = login.getResponse().getHeader(HttpHeaders.SET_COOKIE);
        var refreshToken = cookie.substring(cookie.indexOf('=') + 1, cookie.indexOf(';'));

        requestReset(email);
        reset(tokenFrom(mailpit.awaitLatestEmail(email, 1)), NEW_PASSWORD);

        assertThat(mvc.get().uri("/api/unknown").header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken))
                .hasStatus(HttpStatus.UNAUTHORIZED);
        assertThat(mvc.post()
                        .uri(RefreshCookie.PATH)
                        .header(HttpHeaders.ORIGIN, "http://localhost:4200")
                        .cookie(new Cookie(RefreshCookie.NAME, refreshToken)))
                .hasStatus(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void unknownEmailsGetTheSameAnswerAndNoLink() {
        var tokensBefore = resetTokenCount();

        assertThat(requestReset(uniqueEmail())).hasStatus(HttpStatus.ACCEPTED);

        assertThat(resetTokenCount()).isEqualTo(tokensBefore);
    }

    @Test
    void aLinkCanBeUsedOnlyOnce() {
        var email = createUser();
        requestReset(email);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        assertThat(reset(token, NEW_PASSWORD)).hasStatus(HttpStatus.NO_CONTENT);
        assertThat(reset(token, "yet another passphrase")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(login(email, NEW_PASSWORD)).hasStatus(HttpStatus.OK);
    }

    @Test
    void requestingAgainInvalidatesThePreviousLink() {
        var email = createUser();
        requestReset(email);
        var firstToken = tokenFrom(mailpit.awaitLatestEmail(email, 1));
        requestReset(email);
        var secondToken = tokenFrom(mailpit.awaitLatestEmail(email, 2));

        assertThat(reset(firstToken, NEW_PASSWORD)).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(reset(secondToken, NEW_PASSWORD)).hasStatus(HttpStatus.NO_CONTENT);
    }

    @Test
    void expiredLinksAreRejected() {
        var email = createUser();
        requestReset(email);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));
        jdbc.sql("update password_reset_tokens set expires_at = now() - interval '1 second' where token_hash = ?")
                .param(SecureTokens.hash(token))
                .update();

        assertThat(reset(token, NEW_PASSWORD)).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(login(email, OLD_PASSWORD)).hasStatus(HttpStatus.OK);
    }

    @Test
    void passwordsShorterThanTwelveCharactersAreRejected() {
        var email = createUser();
        requestReset(email);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        assertThat(reset(token, "elevenchars")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(login(email, OLD_PASSWORD)).hasStatus(HttpStatus.OK);
    }

    private String createUser() {
        return users.save(new User(uniqueEmail(), passwordEncoder.encode(OLD_PASSWORD), PersonName.NONE))
                .getEmail();
    }

    private MvcTestResult requestReset(String email) {
        return post("/api/auth/request-password-reset", """
                {"email": "%s"}""".formatted(email));
    }

    private MvcTestResult reset(String token, String password) {
        return post("/api/auth/reset-password", """
                {"token": "%s", "password": "%s"}""".formatted(token, password));
    }

    private MvcTestResult login(String email, String password) {
        return post("/api/auth/login", """
                {"email": "%s", "password": "%s"}""".formatted(email, password));
    }

    private MvcTestResult post(String uri, String json) {
        return mvc.post()
                .uri(uri)
                .contentType(MediaType.APPLICATION_JSON)
                .content(json)
                .exchange();
    }

    private static String tokenFrom(Mailpit.Email mail) {
        var matcher = TOKEN_IN_LINK.matcher(mail.text());
        assertThat(matcher.find()).as("reset link in: %s", mail.text()).isTrue();
        return matcher.group(1);
    }

    private int resetTokenCount() {
        return jdbc.sql("select count(*) from password_reset_tokens")
                .query(Integer.class)
                .single();
    }

    private static String uniqueEmail() {
        return "user-" + UUID.randomUUID() + "@example.com";
    }
}
