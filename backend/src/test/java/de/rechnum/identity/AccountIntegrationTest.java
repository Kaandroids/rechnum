package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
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

    @Test
    void returnsTheEmailOfTheSignedInUserBeforeAnOrganizationIsSelected() throws Exception {
        var email = "user-" + UUID.randomUUID() + "@example.com";
        users.save(new User(email, passwordEncoder.encode(PASSWORD)));

        var result = mvc.get()
                .uri("/api/account")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken(email))
                .exchange();

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(result).bodyJson().extractingPath("$.email").isEqualTo(email);
    }

    @Test
    void requiresAnAccessToken() {
        assertThat(mvc.get().uri("/api/account")).hasStatus(HttpStatus.UNAUTHORIZED);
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
}
