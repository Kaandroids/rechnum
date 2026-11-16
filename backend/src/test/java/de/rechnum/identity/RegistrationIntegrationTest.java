package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import de.rechnum.Mailpit;
import de.rechnum.TestClientAddresses;
import de.rechnum.TestcontainersConfiguration;
import jakarta.servlet.http.Cookie;
import java.util.Arrays;
import java.util.List;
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
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestClientAddresses.class})
class RegistrationIntegrationTest {

    private static final String PASSWORD = "correct horse battery staple";
    private static final String REGISTRATION_SUBJECT = "Registrierung bei rechnum abschließen";
    private static final String ALREADY_REGISTERED_SUBJECT = "Ihr rechnum-Konto";
    private static final Pattern TOKEN_IN_LINK =
            Pattern.compile("http://localhost:4200/complete-registration\\?token=([A-Za-z0-9_-]+)");

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Mailpit mailpit;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private JwtDecoder jwtDecoder;

    @Test
    void registrationLinkCreatesUserWithChosenPassword() {
        var email = uniqueEmail();

        assertThat(register(email.toUpperCase())).hasStatus(HttpStatus.ACCEPTED);
        var mail = mailpit.awaitLatestEmail(email, 1);
        assertThat(mail.subject()).isEqualTo(REGISTRATION_SUBJECT);

        assertThat(complete(tokenFrom(mail), PASSWORD)).hasStatus(HttpStatus.NO_CONTENT);
        assertThat(passwordHashOf(email)).startsWith("{argon2}").doesNotContain(PASSWORD);
    }

    @Test
    void completingTheRegistrationSignsTheNewUserIn() throws Exception {
        var email = uniqueEmail();
        register(email);

        var completed = complete(tokenFrom(mailpit.awaitLatestEmail(email, 1)), PASSWORD);

        var cookie = completed.getResponse().getHeader(HttpHeaders.SET_COOKIE);
        assertThat(cookie)
                .startsWith(RefreshCookie.NAME + "=")
                .contains("Path=" + RefreshCookie.PATH, "HttpOnly", "Secure", "SameSite=Strict");
        // The client gets its access token the way it does on every page load.
        var refreshed = mvc.post()
                .uri(RefreshCookie.PATH)
                .header(HttpHeaders.ORIGIN, "http://localhost:4200")
                .cookie(new Cookie(RefreshCookie.NAME, cookie.substring(cookie.indexOf('=') + 1, cookie.indexOf(';'))))
                .exchange();
        assertThat(refreshed).hasStatus(HttpStatus.OK);
        String accessToken = JsonPath.read(refreshed.getResponse().getContentAsString(), "$.accessToken");
        assertThat(jwtDecoder.decode(accessToken).getSubject())
                .isEqualTo(userIdOf(email).toString());
    }

    @Test
    void theLinkShowsWhichAddressTheAccountIsFor() throws Exception {
        var email = uniqueEmail();
        register(email);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        var preview = post("/api/auth/registration-preview", """
                {"token": "%s"}""".formatted(token));

        assertThat(preview).hasStatus(HttpStatus.OK);
        assertThat((String) JsonPath.read(preview.getResponse().getContentAsString(), "$.email"))
                .isEqualTo(email);
        // Looking does not use the link up.
        assertThat(complete(token, PASSWORD)).hasStatus(HttpStatus.NO_CONTENT);
        assertThat(post("/api/auth/registration-preview", """
                {"token": "%s"}""".formatted(token))).hasStatus(HttpStatus.BAD_REQUEST);
    }

    @Test
    void aRejectedLinkSignsNobodyIn() {
        var result = complete("unknown-token", PASSWORD);

        assertThat(result).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(result.getResponse().getHeader(HttpHeaders.SET_COOKIE)).isNull();
    }

    @Test
    void registeringATakenEmailAnswersTheSameAndNotifiesTheOwner() {
        var email = registerUser();

        assertThat(register(email)).hasStatus(HttpStatus.ACCEPTED);

        assertThat(mailpit.awaitLatestEmail(email, 2).subject()).isEqualTo(ALREADY_REGISTERED_SUBJECT);
        assertThat(userCount(email)).isEqualTo(1);
    }

    @Test
    void registeringAgainInvalidatesThePreviousLink() {
        var email = uniqueEmail();
        register(email);
        var firstToken = tokenFrom(mailpit.awaitLatestEmail(email, 1));
        register(email);
        var secondToken = tokenFrom(mailpit.awaitLatestEmail(email, 2));

        assertThat(complete(firstToken, PASSWORD)).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(complete(secondToken, PASSWORD)).hasStatus(HttpStatus.NO_CONTENT);
    }

    @Test
    void aLinkCanBeUsedOnlyOnce() {
        var email = uniqueEmail();
        register(email);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        assertThat(complete(token, PASSWORD)).hasStatus(HttpStatus.NO_CONTENT);
        assertThat(complete(token, "another long password")).hasStatus(HttpStatus.BAD_REQUEST);
    }

    @Test
    void expiredLinksAreRejected() {
        var email = uniqueEmail();
        register(email);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));
        jdbc.sql("update registration_tokens set expires_at = now() - interval '1 second' where email = ?")
                .param(email)
                .update();

        assertThat(complete(token, PASSWORD)).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(userCount(email)).isZero();
    }

    @Test
    void aLinkStopsWorkingOnceTheEmailHasAnAccount() {
        var email = uniqueEmail();
        register(email);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));
        // The account came about another way while the link was open.
        jdbc.sql("insert into users (email, password_hash) values (?, 'not-a-real-hash')")
                .param(email)
                .update();

        assertThat(complete(token, PASSWORD)).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(passwordHashOf(email)).isEqualTo("not-a-real-hash");
    }

    @Test
    void unknownTokensAreRejected() {
        assertThat(complete("unknown-token", PASSWORD)).hasStatus(HttpStatus.BAD_REQUEST);
    }

    @Test
    void theNameGivenWithThePasswordIsStoredTrimmed() {
        var email = uniqueEmail();
        register(email);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        assertThat(complete(token, PASSWORD, "\"  Anna \"", "\"Neumann\"")).hasStatus(HttpStatus.NO_CONTENT);

        assertThat(nameOf(email)).containsExactly("Anna", "Neumann");
    }

    @Test
    void aNameIsOptionalAndABlankPartCountsAsNotGiven() {
        var email = uniqueEmail();
        register(email);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        assertThat(complete(token, PASSWORD, "\"   \"", "null")).hasStatus(HttpStatus.NO_CONTENT);

        assertThat(nameOf(email)).containsExactly(null, null);
    }

    @Test
    void namesLongerThanAHundredCharactersAreRejected() {
        var email = uniqueEmail();
        register(email);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        assertThat(complete(token, PASSWORD, "\"" + "A".repeat(101) + "\"", "\"Neumann\""))
                .hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(userCount(email)).isZero();
    }

    @Test
    void aNameWithAControlCharacterIsRejectedAsSuchNotAsAnInvalidLink() {
        var email = uniqueEmail();
        register(email);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        var result = complete(token, PASSWORD, "\"An\\u0000na\"", "null");

        assertThat(result).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(result).bodyText().doesNotContain("Invalid or expired token");
        assertThat(userCount(email)).isZero();
    }

    @Test
    void passwordsShorterThanTwelveCharactersAreRejected() {
        var email = uniqueEmail();
        register(email);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));

        assertThat(complete(token, "elevenchars")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(userCount(email)).isZero();
    }

    // The audit log export writes values as they are (ADR 0028): a formula is refused where it is entered (#245).
    @Test
    void anAddressAndANameThatBeginAsAFormulaAreRejected() {
        assertThat(register("=cmd@example.com")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(register("-" + uniqueEmail())).hasStatus(HttpStatus.BAD_REQUEST);

        var email = uniqueEmail();
        register(email);
        var token = tokenFrom(mailpit.awaitLatestEmail(email, 1));
        assertThat(complete(token, PASSWORD, "\"=HYPERLINK(1)\"", "\"Neumann\""))
                .hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(complete(token, PASSWORD, "\"Anna\"", "\" @SUM(1)\"")).hasStatus(HttpStatus.BAD_REQUEST);
        // Stored stripped, so a line break in front would leave the formula first.
        assertThat(complete(token, PASSWORD, "\"\\n=HYPERLINK(1)\"", "\"Neumann\""))
                .hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(userCount(email)).isZero();
    }

    @Test
    void invalidEmailsAreRejected() {
        assertThat(register("not-an-email")).hasStatus(HttpStatus.BAD_REQUEST);
    }

    private String registerUser() {
        var email = uniqueEmail();
        register(email);
        complete(tokenFrom(mailpit.awaitLatestEmail(email, 1)), PASSWORD);
        return email;
    }

    private MvcTestResult register(String email) {
        return post("/api/auth/register", """
                {"email": "%s"}""".formatted(email));
    }

    private MvcTestResult complete(String token, String password) {
        return post("/api/auth/complete-registration", """
                {"token": "%s", "password": "%s"}""".formatted(token, password));
    }

    // The names as JSON values, such as "\"Anna\"" or "null".
    private MvcTestResult complete(String token, String password, String firstName, String lastName) {
        return post("/api/auth/complete-registration", """
                {"token": "%s", "password": "%s", "firstName": %s, "lastName": %s}""".formatted(token, password, firstName, lastName));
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
        assertThat(matcher.find()).as("registration link in: %s", mail.text()).isTrue();
        return matcher.group(1);
    }

    private String passwordHashOf(String email) {
        return jdbc.sql("select password_hash from users where email = ?")
                .param(email)
                .query(String.class)
                .single();
    }

    private List<String> nameOf(String email) {
        return jdbc.sql("select first_name, last_name from users where email = ?")
                .param(email)
                .query((rs, row) -> Arrays.asList(rs.getString("first_name"), rs.getString("last_name")))
                .single();
    }

    private UUID userIdOf(String email) {
        return jdbc.sql("select id from users where email = ?")
                .param(email)
                .query(UUID.class)
                .single();
    }

    private int userCount(String email) {
        return jdbc.sql("select count(*) from users where email = ?")
                .param(email)
                .query(Integer.class)
                .single();
    }

    private static String uniqueEmail() {
        return "user-" + UUID.randomUUID() + "@example.com";
    }
}
