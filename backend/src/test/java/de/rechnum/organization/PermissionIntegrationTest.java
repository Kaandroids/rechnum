package de.rechnum.organization;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Every role against an endpoint for every permission (ADR 0022). */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, PermissionIntegrationTest.ProbeEndpoints.class})
class PermissionIntegrationTest {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @ParameterizedTest
    @EnumSource(Role.class)
    void aRoleReachesExactlyTheEndpointsOfItsPermissions(Role role) {
        var user = user();
        var organization = organizationWith(user, role);

        for (var permission : Permission.values()) {
            var expected = role.permissions().contains(permission) ? HttpStatus.OK : HttpStatus.FORBIDDEN;
            assertThat(probe(permission, accessToken(user, organization)))
                    .as("%s with %s", role, permission)
                    .hasStatus(expected);
        }
    }

    @Test
    void aMissingPermissionIsReportedAsSuch() {
        var user = user();
        var organization = organizationWith(user, Role.VIEWER);

        assertThat(probe(Permission.MANAGE_MEMBERS, accessToken(user, organization)))
                .bodyJson()
                .extractingPath("$.detail")
                .isEqualTo("Missing permission");
    }

    @Test
    void aPermissionNeedsASelectedOrganization() {
        var user = user();
        organizationWith(user, Role.OWNER);

        assertThat(probe(Permission.VIEW_ORGANIZATION, accessToken(user, null)))
                .hasStatus(HttpStatus.FORBIDDEN)
                .bodyJson()
                .extractingPath("$.detail")
                .isEqualTo("No organization selected");
    }

    @Test
    void aPermissionNeedsAMembership() {
        var foreign = organizationWith(user(), Role.OWNER);

        assertThat(probe(Permission.VIEW_ORGANIZATION, accessToken(user(), foreign)))
                .hasStatus(HttpStatus.FORBIDDEN);
    }

    @Test
    void aRoleChangeTakesEffectWithTheNextRequest() {
        var user = user();
        var organization = organizationWith(user, Role.ADMIN);
        var accessToken = accessToken(user, organization);
        assertThat(probe(Permission.MANAGE_MEMBERS, accessToken)).hasStatus(HttpStatus.OK);

        superuser
                .sql("update memberships set role = 'VIEWER' where tenant_id = ?")
                .param(organization)
                .update();

        assertThat(probe(Permission.MANAGE_MEMBERS, accessToken)).hasStatus(HttpStatus.FORBIDDEN);
    }

    private MvcTestResult probe(Permission permission, RequestPostProcessor accessToken) {
        return mvc.get()
                .uri("/api/probes/{permission}", permission)
                .with(accessToken)
                .exchange();
    }

    private static RequestPostProcessor accessToken(UUID userId, UUID organizationId) {
        return jwt().jwt(token -> {
            token.subject(userId.toString()).claim("sid", UUID.randomUUID().toString());
            if (organizationId != null) {
                token.claim("org", organizationId.toString());
            }
        });
    }

    private UUID user() {
        return superuser
                .sql("insert into users (email, password_hash) values (?, 'unused') returning id")
                .param("user-" + UUID.randomUUID() + "@example.com")
                .query(UUID.class)
                .single();
    }

    private UUID organizationWith(UUID userId, Role role) {
        var organization = superuser
                .sql("insert into organizations (name, type) values ('Muster GmbH', 'COMPANY') returning id")
                .query(UUID.class)
                .single();
        superuser
                .sql("insert into memberships (tenant_id, user_id, role) values (?, ?, ?)")
                .params(organization, userId, role.name())
                .update();
        return organization;
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class ProbeEndpoints {

        @Bean
        ProbeController probeController() {
            return new ProbeController();
        }
    }

    // One endpoint per permission; only registered for this test, so it stays out of the API spec.
    @RestController
    static class ProbeController {

        @GetMapping("/api/probes/VIEW_ORGANIZATION")
        @RequiresPermission(Permission.VIEW_ORGANIZATION)
        void viewOrganization() {}

        @GetMapping("/api/probes/UPDATE_ORGANIZATION")
        @RequiresPermission(Permission.UPDATE_ORGANIZATION)
        void updateOrganization() {}

        @GetMapping("/api/probes/MANAGE_MEMBERS")
        @RequiresPermission(Permission.MANAGE_MEMBERS)
        void manageMembers() {}

        @GetMapping("/api/probes/VIEW_AUDIT_LOG")
        @RequiresPermission(Permission.VIEW_AUDIT_LOG)
        void viewAuditLog() {}

        @GetMapping("/api/probes/MANAGE_OWNERS")
        @RequiresPermission(Permission.MANAGE_OWNERS)
        void manageOwners() {}

        @GetMapping("/api/probes/VIEW_DOCUMENTS")
        @RequiresPermission(Permission.VIEW_DOCUMENTS)
        void viewDocuments() {}

        @GetMapping("/api/probes/EDIT_DOCUMENTS")
        @RequiresPermission(Permission.EDIT_DOCUMENTS)
        void editDocuments() {}

        @GetMapping("/api/probes/DELETE_DOCUMENTS")
        @RequiresPermission(Permission.DELETE_DOCUMENTS)
        void deleteDocuments() {}
    }
}
