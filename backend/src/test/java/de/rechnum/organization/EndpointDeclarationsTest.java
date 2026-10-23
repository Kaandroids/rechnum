package de.rechnum.organization;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.InstanceOfAssertFactories.STRING;

import de.rechnum.TestcontainersConfiguration;
import de.rechnum.identity.WithoutOrganization;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.mvc.method.RequestMappingInfo;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

/** Deny by default (ADR 0022): what keeps the application from starting. */
@SpringBootTest
@Import(TestcontainersConfiguration.class)
class EndpointDeclarationsTest {

    @Autowired
    @Qualifier("requestMappingHandlerMapping")
    private RequestMappingHandlerMapping endpoints;

    @Test
    void everyEndpointOfTheApplicationIsDeclared() {
        assertThat(endpoints.getHandlerMethods().values())
                .anyMatch(endpoint -> endpoint.getBeanType().equals(OrganizationController.class));
        assertThat(EndpointDeclarations.problems(endpoints.getHandlerMethods())).isEmpty();
    }

    @Test
    void anEndpointWithAPermissionOrWithoutOrganizationIsAccepted() throws NoSuchMethodException {
        assertThat(problems("/api/samples", "withPermission")).isEmpty();
        assertThat(problems("/api/samples", "withoutOrganization")).isEmpty();
    }

    @Test
    void anUndeclaredEndpointIsRejected() throws NoSuchMethodException {
        assertThat(problems("/api/samples", "undeclared")).singleElement(STRING).contains("must declare either");
    }

    @Test
    void anEndpointDeclaringBothIsRejected() throws NoSuchMethodException {
        assertThat(problems("/api/samples", "both")).hasSize(1);
    }

    // The permission check only runs for /api.
    @Test
    void anEndpointOutsideTheApiIsRejected() throws NoSuchMethodException {
        assertThat(problems("/webhooks/samples", "withPermission"))
                .singleElement(STRING)
                .contains("is outside /api/");
    }

    @Test
    void frameworkEndpointsAreNotChecked() throws NoSuchMethodException {
        var endpoint = new HandlerMethod(new Object(), Object.class.getMethod("toString"));

        assertThat(EndpointDeclarations.problems(
                        Map.of(RequestMappingInfo.paths("/error").build(), endpoint)))
                .isEmpty();
    }

    private static List<String> problems(String path, String method) throws NoSuchMethodException {
        var endpoint = new HandlerMethod(new Samples(), Samples.class.getDeclaredMethod(method));
        return EndpointDeclarations.problems(
                Map.of(RequestMappingInfo.paths(path).build(), endpoint));
    }

    static class Samples {

        @RequiresPermission(Permission.MANAGE_MEMBERS)
        void withPermission() {}

        @WithoutOrganization
        void withoutOrganization() {}

        void undeclared() {}

        @RequiresPermission(Permission.MANAGE_MEMBERS)
        @WithoutOrganization
        void both() {}
    }
}
