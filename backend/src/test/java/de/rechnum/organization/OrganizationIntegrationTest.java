package de.rechnum.organization;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;

import com.jayway.jsonpath.JsonPath;
import de.rechnum.AuditTrail;
import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class OrganizationIntegrationTest {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private Superuser superuser;

    @Test
    void theCreatorBecomesTheOwner() {
        var user = createUser();

        var result = create(user, "  Muster GmbH  ");

        assertThat(result).hasStatus(HttpStatus.CREATED);
        assertThat(result).bodyJson().extractingPath("$.name").isEqualTo("Muster GmbH");
        assertThat(result).bodyJson().extractingPath("$.role").isEqualTo("OWNER");
        assertThat(superuser.sql("""
                        select m.role from memberships m join organizations o on o.id = m.tenant_id
                        where m.user_id = ? and o.type = 'COMPANY'""").param(user).query(String.class).single()).isEqualTo("OWNER");
    }

    @Test
    void creatingIsRecordedInTheAuditLog() {
        var user = createUser();

        var organizationId = idOf(create(user, "Muster GmbH"));

        var email = superuser
                .sql("select email from users where id = ?")
                .param(user)
                .query(String.class)
                .single();
        // Its settings set up with it write entries of their own (OrganizationSetupTest).
        assertThat(AuditTrail.entries(superuser, organizationId))
                .contains("organization.created " + email + " - {\"name\": \"Muster GmbH\"}");
    }

    @Test
    void aUserListsOnlyTheirOwnOrganizations() {
        var user = createUser();
        var otherUser = createUser();
        create(user, "Beta GmbH");
        create(user, "Alpha GmbH");
        create(otherUser, "Gamma GmbH");

        var result = list(user);

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(result).bodyJson().extractingPath("$[*].name").asArray().containsExactly("Alpha GmbH", "Beta GmbH");
        assertThat(result).bodyJson().extractingPath("$[*].role").asArray().containsOnly("OWNER");
    }

    @Test
    void aUserWithoutOrganizationsGetsAnEmptyList() {
        assertThat(list(createUser())).bodyJson().isEqualTo("[]");
    }

    @Test
    void theNameIsRequired() {
        assertThat(create(createUser(), " ")).hasStatus(HttpStatus.BAD_REQUEST);
    }

    @Test
    void theNameIsLimitedTo200Characters() {
        assertThat(create(createUser(), "a".repeat(201))).hasStatus(HttpStatus.BAD_REQUEST);
    }

    @Test
    void organizationsRequireAnAccessToken() {
        assertThat(mvc.get().uri("/api/organizations")).hasStatus(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void theCurrentOrganizationIsTheSelectedOneWithTheUsersRole() {
        var user = createUser();
        var organizationId = idOf(create(user, "Muster GmbH"));

        var result = current(accessToken(user, organizationId));

        assertThat(result).hasStatus(HttpStatus.OK);
        assertThat(result).bodyJson().extractingPath("$.id").isEqualTo(organizationId.toString());
        assertThat(result).bodyJson().extractingPath("$.role").isEqualTo("OWNER");
        assertThat(result)
                .bodyJson()
                .extractingPath("$.permissions")
                .asArray()
                .containsExactly(
                        "VIEW_ORGANIZATION",
                        "UPDATE_ORGANIZATION",
                        "MANAGE_MEMBERS",
                        "VIEW_AUDIT_LOG",
                        "MANAGE_OWNERS",
                        "VIEW_DOCUMENTS",
                        "EDIT_DOCUMENTS",
                        "DELETE_DOCUMENTS");
    }

    @Test
    void thereIsNoCurrentOrganizationWithoutASelection() {
        assertThat(current(accessToken(createUser()))).hasStatus(HttpStatus.FORBIDDEN);
    }

    @Test
    void aRemovedMemberLosesAccessWithTheNextRequest() {
        var user = createUser();
        var organizationId = idOf(create(user, "Muster GmbH"));
        var accessToken = accessToken(user, organizationId);
        assertThat(current(accessToken)).hasStatus(HttpStatus.OK);
        addOwner(organizationId);

        superuser
                .sql("delete from memberships where tenant_id = ? and user_id = ?")
                .params(organizationId, user)
                .update();

        assertThat(current(accessToken)).hasStatus(HttpStatus.FORBIDDEN);
    }

    @Test
    void aRoleChangeTakesEffectWithTheNextRequest() {
        var user = createUser();
        var organizationId = idOf(create(user, "Muster GmbH"));
        var accessToken = accessToken(user, organizationId);
        assertThat(current(accessToken)).bodyJson().extractingPath("$.role").isEqualTo("OWNER");
        addOwner(organizationId);

        superuser
                .sql("update memberships set role = 'VIEWER' where tenant_id = ? and user_id = ?")
                .params(organizationId, user)
                .update();

        assertThat(current(accessToken)).bodyJson().extractingPath("$.role").isEqualTo("VIEWER");
    }

    @Test
    void aTokenForAForeignOrganizationIsRejected() {
        var foreignOrganization = idOf(create(createUser(), "Fremd GmbH"));

        var result = current(accessToken(createUser(), foreignOrganization));

        assertThat(result).hasStatus(HttpStatus.FORBIDDEN);
    }

    private MvcTestResult current(RequestPostProcessor accessToken) {
        return mvc.get().uri("/api/organizations/current").with(accessToken).exchange();
    }

    private static UUID idOf(MvcTestResult result) {
        try {
            return UUID.fromString(JsonPath.read(result.getResponse().getContentAsString(), "$.id"));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private MvcTestResult create(UUID userId, String name) {
        return mvc.post()
                .uri("/api/organizations")
                .with(accessToken(userId))
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"name": "%s", "headOffice": {"street": "Lindenallee 4", "postcode": "50667", "city": "Köln"}, "linesOfBusiness": [{"code": "CONSULTING"}]}""".formatted(name))
                .exchange();
    }

    private MvcTestResult list(UUID userId) {
        return mvc.get().uri("/api/organizations").with(accessToken(userId)).exchange();
    }

    private static RequestPostProcessor accessToken(UUID userId) {
        return jwt().jwt(token ->
                token.subject(userId.toString()).claim("sid", UUID.randomUUID().toString()));
    }

    private static RequestPostProcessor accessToken(UUID userId, UUID organizationId) {
        return jwt().jwt(token -> token.subject(userId.toString())
                .claim("sid", UUID.randomUUID().toString())
                .claim("org", organizationId.toString()));
    }

    // The organization keeps an owner when the user's own membership changes.
    private void addOwner(UUID organizationId) {
        superuser
                .sql("insert into memberships (tenant_id, user_id, role) values (?, ?, 'OWNER')")
                .params(organizationId, createUser())
                .update();
    }

    private UUID createUser() {
        return jdbc.sql("insert into users (email, password_hash) values (?, 'unused') returning id")
                .param("user-" + UUID.randomUUID() + "@example.com")
                .query(UUID.class)
                .single();
    }
}
