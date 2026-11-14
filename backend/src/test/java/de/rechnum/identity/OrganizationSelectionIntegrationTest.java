package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import de.rechnum.Superuser;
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
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestClientAddresses.class})
class OrganizationSelectionIntegrationTest {

    private static final String PASSWORD = "correct horse battery staple";
    private static final String FRONTEND_ORIGIN = "http://localhost:4200";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private UserRepository users;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private JwtDecoder jwtDecoder;

    @Test
    void selectingAnOrganizationIssuesATokenForItInTheSameSession() {
        var login = login();
        var organizationId = createOrganizationWithMember(login.userId());

        var result = select(login.accessToken(), organizationId);

        assertThat(result).hasStatus(HttpStatus.OK);
        var selected = decode(accessTokenFrom(result));
        var original = decode(login.accessToken());
        assertThat(selected.getClaimAsString("org")).isEqualTo(organizationId.toString());
        assertThat(selected.getClaimAsString(AccessTokenClaims.SESSION_ID))
                .isEqualTo(original.getClaimAsString(AccessTokenClaims.SESSION_ID));
        assertThat(selected.getExpiresAt()).isEqualTo(original.getExpiresAt());
        assertThat(selected.getId()).isNotEqualTo(original.getId());
    }

    @Test
    void theSelectedTokenActsInTheOrganization() {
        var login = login();
        var organizationId = createOrganizationWithMember(login.userId());

        var result = currentOrganization(accessTokenFrom(select(login.accessToken(), organizationId)));

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(result).bodyJson().extractingPath("$.id").isEqualTo(organizationId.toString());
    }

    @Test
    void aTokenOfOneOrganizationCanSwitchToAnother() {
        var login = login();
        var first = createOrganizationWithMember(login.userId());
        var second = createOrganizationWithMember(login.userId());
        var firstToken = accessTokenFrom(select(login.accessToken(), first));

        var result = select(firstToken, second);

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(decode(accessTokenFrom(result)).getClaimAsString("org")).isEqualTo(second.toString());
    }

    @Test
    void aRemovedMemberCannotSelectOrRefreshIntoTheOrganization() {
        var login = login();
        var organizationId = createOrganizationWithMember(login.userId());
        // Another owner, so that the organization keeps one.
        var otherOwner = users.save(new User("owner-" + UUID.randomUUID() + "@example.com", "unused", PersonName.NONE));
        superuser
                .sql("insert into memberships (tenant_id, user_id, role) values (?, ?, 'OWNER')")
                .params(organizationId, otherOwner.getId())
                .update();
        superuser
                .sql("delete from memberships where tenant_id = ? and user_id = ?")
                .params(organizationId, login.userId())
                .update();

        assertThat(select(login.accessToken(), organizationId)).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(refresh(login.refreshToken(), """
                        {"organizationId": "%s"}""".formatted(organizationId))).hasStatus(HttpStatus.FORBIDDEN);
    }

    @Test
    void selectingIsRejectedAfterLogout() {
        var login = login();
        var organizationId = createOrganizationWithMember(login.userId());
        mvc.post()
                .uri("/api/auth/logout")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + login.accessToken())
                .exchange();

        assertThat(select(login.accessToken(), organizationId)).hasStatus(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void selectingNeedsAValidOrganizationId() {
        var accessToken = login().accessToken();

        assertThat(select(accessToken, "{}")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(select(accessToken, """
                        {"organizationId": "not-an-id"}""")).hasStatus(HttpStatus.BAD_REQUEST);
    }

    @Test
    void aUserCannotSelectAnOrganizationTheyDoNotBelongTo() {
        var login = login();
        var foreignOrganization = createOrganizationWithMember(login().userId());

        assertThat(select(login.accessToken(), foreignOrganization)).hasStatus(HttpStatus.FORBIDDEN);
    }

    @Test
    void selectingRequiresAnAccessToken() {
        var result = mvc.post()
                .uri("/api/auth/organization")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"organizationId": "%s"}""".formatted(UUID.randomUUID()))
                .exchange();

        assertThat(result).hasStatus(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void refreshIssuesATokenForTheNamedOrganization() {
        var login = login();
        var organizationId = createOrganizationWithMember(login.userId());

        var result = refresh(login.refreshToken(), """
                {"organizationId": "%s"}""".formatted(organizationId));

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(decode(accessTokenFrom(result)).getClaimAsString("org")).isEqualTo(organizationId.toString());
    }

    @Test
    void refreshWithoutAnOrganizationIssuesATokenWithoutOne() {
        var result = refresh(login().refreshToken(), null);

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(decode(accessTokenFrom(result)).hasClaim("org")).isFalse();
    }

    @Test
    void aRefreshedTokenActsInTheOrganization() {
        var login = login();
        var organizationId = createOrganizationWithMember(login.userId());

        var refreshed = refresh(login.refreshToken(), """
                {"organizationId": "%s"}""".formatted(organizationId));

        assertThat(currentOrganization(accessTokenFrom(refreshed))).hasStatus(HttpStatus.OK);
    }

    // What the generated frontend client sends when it names no organization.
    @Test
    void refreshWithAJsonContentTypeAndNoBodyIssuesATokenWithoutOrganization() {
        var result = mvc.post()
                .uri(RefreshCookie.PATH)
                .header(HttpHeaders.ORIGIN, FRONTEND_ORIGIN)
                .cookie(new Cookie(RefreshCookie.NAME, login().refreshToken()))
                .contentType(MediaType.APPLICATION_JSON)
                .exchange();

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(decode(accessTokenFrom(result)).hasClaim("org")).isFalse();
    }

    @Test
    void refreshWithANullOrganizationIssuesATokenWithoutOne() {
        var result = refresh(login().refreshToken(), """
                {"organizationId": null}""");

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(decode(accessTokenFrom(result)).hasClaim("org")).isFalse();
    }

    @Test
    void refreshWithAnInvalidOrganizationIdKeepsTheRefreshToken() {
        var login = login();

        var result = refresh(login.refreshToken(), """
                {"organizationId": "not-an-id"}""");

        assertThat(result).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(refresh(login.refreshToken(), null)).hasStatus(HttpStatus.OK);
    }

    @Test
    void refreshForAForeignOrganizationIsRejectedAndKeepsTheRefreshToken() {
        var login = login();
        var foreignOrganization = createOrganizationWithMember(login().userId());

        var result = refresh(login.refreshToken(), """
                {"organizationId": "%s"}""".formatted(foreignOrganization));

        assertThat(result).hasStatus(HttpStatus.FORBIDDEN);
        assertThat(result.getResponse().getHeader(HttpHeaders.SET_COOKIE)).isNull();
        assertThat(refresh(login.refreshToken(), null)).hasStatus(HttpStatus.OK);
    }

    private record Login(UUID userId, String accessToken, String refreshToken) {}

    private Login login() {
        var user = users.save(new User(
                "user-" + UUID.randomUUID() + "@example.com", passwordEncoder.encode(PASSWORD), PersonName.NONE));
        var result = mvc.post()
                .uri("/api/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email": "%s", "password": "%s"}""".formatted(user.getEmail(), PASSWORD))
                .exchange();
        assertThat(result).hasStatus(HttpStatus.OK);
        var cookie = result.getResponse().getHeader(HttpHeaders.SET_COOKIE);
        return new Login(
                user.getId(), accessTokenFrom(result), cookie.substring(cookie.indexOf('=') + 1, cookie.indexOf(';')));
    }

    private MvcTestResult select(String accessToken, UUID organizationId) {
        return select(accessToken, """
                {"organizationId": "%s"}""".formatted(organizationId));
    }

    private MvcTestResult select(String accessToken, String body) {
        return mvc.post()
                .uri("/api/auth/organization")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .exchange();
    }

    private MvcTestResult currentOrganization(String accessToken) {
        return mvc.get()
                .uri("/api/organizations/current")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken)
                .exchange();
    }

    private MvcTestResult refresh(String refreshToken, String body) {
        var request = mvc.post()
                .uri(RefreshCookie.PATH)
                .header(HttpHeaders.ORIGIN, FRONTEND_ORIGIN)
                .cookie(new Cookie(RefreshCookie.NAME, refreshToken));
        if (body != null) {
            request.contentType(MediaType.APPLICATION_JSON).content(body);
        }
        return request.exchange();
    }

    private UUID createOrganizationWithMember(UUID userId) {
        var organizationId = superuser
                .sql("insert into organizations (name, type) values ('Muster GmbH', 'COMPANY') returning id")
                .query(UUID.class)
                .single();
        superuser
                .sql("insert into memberships (tenant_id, user_id, role) values (?, ?, 'OWNER')")
                .params(organizationId, userId)
                .update();
        return organizationId;
    }

    private Jwt decode(String accessToken) {
        return jwtDecoder.decode(accessToken);
    }

    private static String accessTokenFrom(MvcTestResult result) {
        try {
            return JsonPath.read(result.getResponse().getContentAsString(), "$.accessToken");
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
