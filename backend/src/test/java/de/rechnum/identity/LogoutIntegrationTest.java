package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import de.rechnum.TestClientAddresses;
import de.rechnum.TestcontainersConfiguration;
import jakarta.servlet.http.Cookie;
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
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestClientAddresses.class})
class LogoutIntegrationTest {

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

    @Test
    void logoutRevokesTheSessionAndClearsTheCookie() {
        var tokens = tokensFrom(login());

        var result = logout(tokens.accessToken());

        assertThat(result).hasStatus(HttpStatus.NO_CONTENT);
        assertThat(result.getResponse().getHeader(HttpHeaders.SET_COOKIE))
                .startsWith(RefreshCookie.NAME + "=;")
                .contains("Max-Age=0", "Path=" + RefreshCookie.PATH);
        assertThat(revokedSessionCount(tokens.refreshToken())).isEqualTo(1);
    }

    @Test
    void theAccessTokenIsRejectedAfterLogout() {
        var tokens = tokensFrom(login());
        logout(tokens.accessToken());

        assertThat(callApi(tokens.accessToken())).hasStatus(HttpStatus.UNAUTHORIZED);
        assertThat(logout(tokens.accessToken())).hasStatus(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void accessTokensOfOtherTabsAreRejectedAfterLogout() {
        var firstTab = tokensFrom(login());
        var secondTab = tokensFrom(refresh(firstTab.refreshToken()));

        logout(firstTab.accessToken());

        assertThat(callApi(secondTab.accessToken())).hasStatus(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void theRefreshTokenIsRejectedAfterLogout() {
        var tokens = tokensFrom(login());
        logout(tokens.accessToken());

        assertThat(refresh(tokens.refreshToken())).hasStatus(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void detectedReuseAlsoRejectsAccessTokensOfTheSession() {
        var stolen = tokensFrom(login());
        var rotated = tokensFrom(refresh(stolen.refreshToken()));
        jdbc.sql("update refresh_tokens set used_at = now() - interval '31 seconds' where token_hash = ?")
                .param(SecureTokens.hash(stolen.refreshToken()))
                .update();

        refresh(stolen.refreshToken());

        assertThat(callApi(rotated.accessToken())).hasStatus(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void logoutRequiresAnAccessToken() {
        assertThat(mvc.post().uri("/api/auth/logout")).hasStatus(HttpStatus.UNAUTHORIZED);
    }

    private record Tokens(String accessToken, String refreshToken) {}

    private MvcTestResult login() {
        var user = users.save(new User(uniqueEmail(), passwordEncoder.encode(PASSWORD), PersonName.NONE));
        return mvc.post()
                .uri("/api/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email": "%s", "password": "%s"}""".formatted(user.getEmail(), PASSWORD))
                .exchange();
    }

    private MvcTestResult refresh(String refreshToken) {
        return mvc.post()
                .uri(RefreshCookie.PATH)
                .header(HttpHeaders.ORIGIN, FRONTEND_ORIGIN)
                .cookie(new Cookie(RefreshCookie.NAME, refreshToken))
                .exchange();
    }

    private MvcTestResult logout(String accessToken) {
        return mvc.post()
                .uri("/api/auth/logout")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken)
                .exchange();
    }

    // No endpoint needs a login yet: 404 means the token was accepted, 401 that it was rejected.
    private MvcTestResult callApi(String accessToken) {
        return mvc.get()
                .uri("/api/unknown")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken)
                .exchange();
    }

    private static Tokens tokensFrom(MvcTestResult result) {
        assertThat(result).hasStatus(HttpStatus.OK);
        var cookie = result.getResponse().getHeader(HttpHeaders.SET_COOKIE);
        try {
            String accessToken = JsonPath.read(result.getResponse().getContentAsString(), "$.accessToken");
            return new Tokens(accessToken, cookie.substring(cookie.indexOf('=') + 1, cookie.indexOf(';')));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private int revokedSessionCount(String refreshToken) {
        return jdbc.sql("""
                        select count(*) from sessions s join refresh_tokens t on t.session_id = s.id
                        where t.token_hash = ? and s.revoked_at is not null""")
                .param(SecureTokens.hash(refreshToken))
                .query(Integer.class)
                .single();
    }

    private static String uniqueEmail() {
        return "user-" + UUID.randomUUID() + "@example.com";
    }
}
