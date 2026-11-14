package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import com.jayway.jsonpath.JsonPath;
import de.rechnum.TestClientAddresses;
import de.rechnum.TestcontainersConfiguration;
import jakarta.servlet.http.Cookie;
import java.time.Duration;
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
class RefreshIntegrationTest {

    private static final String PASSWORD = "correct horse battery staple";
    private static final String FRONTEND_ORIGIN = "http://localhost:4200";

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
    void refreshRotatesTheTokenAndKeepsTheSession() throws Exception {
        var login = login();

        var result = refresh(login.refreshToken());

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(result).bodyJson().extractingPath("$.expiresIn").isEqualTo(900);
        var newRefreshToken = refreshTokenFrom(result);
        assertThat(newRefreshToken).isNotEqualTo(login.refreshToken());
        assertThat(sessionIdOf(accessTokenFrom(result))).isEqualTo(login.sessionId());
        assertThat(refresh(newRefreshToken)).hasStatus(HttpStatus.OK);
    }

    @Test
    void reuseWithinTheIntervalIsRejectedButKeepsTheSession() {
        var login = login();
        var newRefreshToken = refreshTokenFrom(refresh(login.refreshToken()));

        var reuse = refresh(login.refreshToken());

        assertThat(reuse).hasStatus(HttpStatus.UNAUTHORIZED);
        // The losing tab must not delete the cookie the winning tab has just received.
        assertThat(reuse.getResponse().getHeader(HttpHeaders.SET_COOKIE)).isNull();
        assertThat(refresh(newRefreshToken)).hasStatus(HttpStatus.OK);
    }

    @Test
    void reuseAfterTheIntervalRevokesTheSession() {
        var login = login();
        var newRefreshToken = refreshTokenFrom(refresh(login.refreshToken()));
        jdbc.sql("update refresh_tokens set used_at = now() - interval '31 seconds' where token_hash = ?")
                .param(SecureTokens.hash(login.refreshToken()))
                .update();

        assertThat(refresh(login.refreshToken())).hasStatus(HttpStatus.UNAUTHORIZED);

        assertThat(refresh(newRefreshToken)).hasStatus(HttpStatus.UNAUTHORIZED);
        assertThat(isRevoked(login.sessionId())).isTrue();
    }

    @Test
    void expiredRefreshTokensAreRejected() {
        var login = login();
        jdbc.sql("update refresh_tokens set expires_at = now() - interval '1 second' where token_hash = ?")
                .param(SecureTokens.hash(login.refreshToken()))
                .update();

        assertThat(refresh(login.refreshToken())).hasStatus(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void sessionsEndAtTheAbsoluteTimeout() {
        var login = login();
        jdbc.sql("update sessions set expires_at = now() - interval '1 second' where id = ?")
                .param(login.sessionId())
                .update();

        assertThat(refresh(login.refreshToken())).hasStatus(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void refreshTokensNeverOutliveTheirSession() {
        var login = login();
        jdbc.sql("update sessions set expires_at = now() + interval '1 day' where id = ?")
                .param(login.sessionId())
                .update();

        var cookie = refresh(login.refreshToken()).getResponse().getHeader(HttpHeaders.SET_COOKIE);

        assertThat(maxAgeOf(cookie)).isCloseTo(Duration.ofDays(1).toSeconds(), within(60L));
    }

    @Test
    void requestsFromOtherOriginsAreRejectedWithoutUsingTheToken() {
        var login = login();

        assertThat(refresh(login.refreshToken(), "https://evil.example")).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(refresh(login.refreshToken(), "http://localhost:4200.evil.example"))
                .hasStatus(HttpStatus.FORBIDDEN);
        assertThat(refresh(login.refreshToken(), "null")).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(refresh(login.refreshToken(), null)).hasStatus(HttpStatus.FORBIDDEN);

        assertThat(refresh(login.refreshToken())).hasStatus(HttpStatus.OK);
    }

    @Test
    void missingAndUnknownTokensAreRejected() {
        assertThat(mvc.post().uri(RefreshCookie.PATH).header(HttpHeaders.ORIGIN, FRONTEND_ORIGIN))
                .hasStatus(HttpStatus.UNAUTHORIZED);
        assertThat(refresh("unknown-token")).hasStatus(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void anExpiredAccessTokenDoesNotBlockTheRefresh() {
        var login = login();

        assertThat(mvc.post()
                        .uri(RefreshCookie.PATH)
                        .header(HttpHeaders.ORIGIN, FRONTEND_ORIGIN)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer expired.or.invalid")
                        .cookie(new Cookie(RefreshCookie.NAME, login.refreshToken())))
                .hasStatus(HttpStatus.OK);
    }

    private record Login(String refreshToken, UUID sessionId) {}

    private Login login() {
        var user = users.save(new User(uniqueEmail(), passwordEncoder.encode(PASSWORD), PersonName.NONE));
        var result = mvc.post()
                .uri("/api/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email": "%s", "password": "%s"}""".formatted(user.getEmail(), PASSWORD))
                .exchange();
        return new Login(refreshTokenFrom(result), sessionIdOf(accessTokenFrom(result)));
    }

    private MvcTestResult refresh(String refreshToken) {
        return refresh(refreshToken, FRONTEND_ORIGIN);
    }

    private MvcTestResult refresh(String refreshToken, String origin) {
        var request = mvc.post().uri(RefreshCookie.PATH).cookie(new Cookie(RefreshCookie.NAME, refreshToken));
        if (origin != null) {
            request.header(HttpHeaders.ORIGIN, origin);
        }
        return request.exchange();
    }

    private static String refreshTokenFrom(MvcTestResult result) {
        var cookie = result.getResponse().getHeader(HttpHeaders.SET_COOKIE);
        assertThat(cookie).startsWith(RefreshCookie.NAME + "=");
        return cookie.substring(cookie.indexOf('=') + 1, cookie.indexOf(';'));
    }

    private static String accessTokenFrom(MvcTestResult result) {
        try {
            return JsonPath.read(result.getResponse().getContentAsString(), "$.accessToken");
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private UUID sessionIdOf(String accessToken) {
        return UUID.fromString(jwtDecoder.decode(accessToken).getClaimAsString(AccessTokenClaims.SESSION_ID));
    }

    private boolean isRevoked(UUID sessionId) {
        return jdbc.sql("select revoked_at is not null from sessions where id = ?")
                .param(sessionId)
                .query(Boolean.class)
                .single();
    }

    private static long maxAgeOf(String cookie) {
        var start = cookie.indexOf("Max-Age=") + "Max-Age=".length();
        var end = cookie.indexOf(';', start);
        return Long.parseLong(cookie.substring(start, end < 0 ? cookie.length() : end));
    }

    private static String uniqueEmail() {
        return "user-" + UUID.randomUUID() + "@example.com";
    }
}
