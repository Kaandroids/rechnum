package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import de.rechnum.Superuser;
import de.rechnum.TestClientAddresses;
import de.rechnum.TestcontainersConfiguration;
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
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestClientAddresses.class})
class AccountIntegrationTest {

    private static final String PASSWORD = "correct horse battery staple";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private UserRepository users;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private Superuser superuser;

    @Test
    void returnsTheEmailOfTheSignedInUserBeforeAnOrganizationIsSelected() throws Exception {
        var email = createUser();

        var result = account(accessToken(email));

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(result).bodyJson().extractingPath("$.email").isEqualTo(email);
        // Made without a name, like every account before names were asked (#159).
        assertThat(result).bodyJson().extractingPath("$.firstName").isNull();
        assertThat(result).bodyJson().extractingPath("$.lastName").isNull();
    }

    @Test
    void returnsTheNameOfTheSignedInUser() throws Exception {
        var email = "user-" + UUID.randomUUID() + "@example.com";
        users.save(new User(email, passwordEncoder.encode(PASSWORD), new PersonName("Anna", "Neumann")));

        var result = account(accessToken(email));

        assertThat(result).bodyJson().extractingPath("$.firstName").isEqualTo("Anna");
        assertThat(result).bodyJson().extractingPath("$.lastName").isEqualTo("Neumann");
    }

    @Test
    void returnsTheEmailWithAnOrganizationSelected() throws Exception {
        var email = createUser();

        var result = account(withOrganization(accessToken(email)));

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(result).bodyJson().extractingPath("$.email").isEqualTo(email);
    }

    @Test
    void endsTheSessionOfADeletedAccount() throws Exception {
        var email = createUser();
        var accessToken = accessToken(email);
        superuser.sql("delete from users where email = ?").param(email).update();

        assertThat(account(accessToken)).hasStatus(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void requiresAnAccessToken() {
        assertThat(mvc.get().uri("/api/account")).hasStatus(HttpStatus.UNAUTHORIZED);
    }

    private String createUser() {
        var email = "user-" + UUID.randomUUID() + "@example.com";
        users.save(new User(email, passwordEncoder.encode(PASSWORD), PersonName.NONE));
        return email;
    }

    private MvcTestResult account(String accessToken) {
        return mvc.get()
                .uri("/api/account")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken)
                .exchange();
    }

    private String accessToken(String email) throws Exception {
        var login = mvc.post()
                .uri("/api/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email": "%s", "password": "%s"}""".formatted(email, PASSWORD))
                .exchange();
        assertThat(login).hasStatus(HttpStatus.OK);
        return JsonPath.read(login.getResponse().getContentAsString(), "$.accessToken");
    }

    private String withOrganization(String accessToken) throws Exception {
        var created = mvc.post()
                .uri("/api/organizations")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"name": "Muster GmbH", "headOffice": {"street": "Lindenallee 4", "postcode": "50667", "city": "Köln"}, "linesOfBusiness": [{"code": "CONSULTING"}]}""")
                .exchange();
        assertThat(created).hasStatus(HttpStatus.CREATED);
        String organizationId = JsonPath.read(created.getResponse().getContentAsString(), "$.id");
        var selected = mvc.post()
                .uri("/api/auth/organization")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"organizationId": "%s"}""".formatted(organizationId))
                .exchange();
        assertThat(selected).hasStatus(HttpStatus.OK);
        return JsonPath.read(selected.getResponse().getContentAsString(), "$.accessToken");
    }
}
