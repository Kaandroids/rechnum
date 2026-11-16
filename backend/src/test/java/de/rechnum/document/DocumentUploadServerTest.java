package de.rechnum.document;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;

// Through a real server, since MockMvc does not parse multipart requests: what the servlet does with a large upload
// before any code of rechnum runs (application.yml, spring.servlet.multipart). With limits of 1 MB here, so a request
// over them is still small enough for the server to answer instead of closing the connection, which it does for a
// body far over the limit that it does not read; the browser checks the size before sending (#268).
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {"spring.servlet.multipart.max-file-size=1MB", "spring.servlet.multipart.max-request-size=1MB"})
@Import(TestcontainersConfiguration.class)
class DocumentUploadServerTest {

    // Over the servlet's limit, so it is only refused once read.
    private static final int TOO_LARGE = 1536 * 1024;

    @LocalServerPort
    private int port;

    @Autowired
    private Superuser superuser;

    @Autowired
    private JwtEncoder encoder;

    @Test
    void anUploadIsNotReadForSomeoneNotAllowedToUpload() {
        var organization = organization();

        assertThat(upload(member(organization, "VIEWER"), organization, TOO_LARGE))
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    void anUploadFarOverTheLimitIsRefusedAsTooLarge() {
        var organization = organization();

        assertThat(upload(member(organization, "ACCOUNTANT"), organization, TOO_LARGE))
                .isEqualTo(HttpStatus.CONTENT_TOO_LARGE);
    }

    private HttpStatusCode upload(UUID userId, UUID organization, int size) {
        var content = new byte[size];
        System.arraycopy("%PDF-".getBytes(), 0, content, 0, 5);
        var body = new LinkedMultiValueMap<String, Object>();
        body.add("file", new ByteArrayResource(content) {
            @Override
            public String getFilename() {
                return "Jahresordner_2025.pdf";
            }
        });
        return RestClient.create("http://localhost:" + port)
                .post()
                .uri("/api/organizations/current/documents")
                .headers(headers -> headers.setBearerAuth(accessToken(userId, organization)))
                .contentType(MediaType.MULTIPART_FORM_DATA)
                .body(body)
                .exchange((request, response) -> response.getStatusCode());
    }

    private String accessToken(UUID userId, UUID organization) {
        var now = Instant.now();
        var claims = JwtClaimsSet.builder()
                .subject(userId.toString())
                .id(UUID.randomUUID().toString())
                .issuedAt(now)
                .expiresAt(now.plusSeconds(300))
                .claim("sid", UUID.randomUUID().toString())
                .claim("org", organization.toString())
                .build();
        return encoder.encode(JwtEncoderParameters.from(
                        JwsHeader.with(MacAlgorithm.HS256).build(), claims))
                .getTokenValue();
    }

    private UUID organization() {
        return superuser
                .sql("insert into organizations (name, type) values ('Muster GmbH', 'COMPANY') returning id")
                .query(UUID.class)
                .single();
    }

    private UUID member(UUID organization, String role) {
        var userId = superuser
                .sql("insert into users (email, password_hash) values (?, 'unused') returning id")
                .param("member-" + UUID.randomUUID() + "@example.com")
                .query(UUID.class)
                .single();
        superuser
                .sql("insert into memberships (tenant_id, user_id, role) values (?, ?, ?)")
                .params(organization, userId, role)
                .update();
        return userId;
    }
}
