package de.rechnum.organization;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.TestcontainersConfiguration;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

/** Deny by default (ADR 0022): every endpoint states whether it needs a permission, and only one of the two. */
@SpringBootTest
@Import(TestcontainersConfiguration.class)
class EndpointPermissionsTest {

    @Autowired
    @Qualifier("requestMappingHandlerMapping")
    private RequestMappingHandlerMapping endpoints;

    @Test
    void everyEndpointDeclaresAPermissionOrThatItActsInNoOrganization() {
        var rechnumEndpoints = endpoints.getHandlerMethods().values().stream()
                .filter(endpoint -> endpoint.getBeanType().getPackageName().startsWith("de.rechnum"))
                .toList();

        assertThat(rechnumEndpoints).isNotEmpty();
        assertThat(rechnumEndpoints)
                .filteredOn(endpoint -> endpoint.hasMethodAnnotation(RequiresPermission.class)
                        == PermissionInterceptor.actsInNoOrganization(endpoint))
                .extracting(endpoint -> endpoint.getShortLogMessage())
                .isEmpty();
    }
}
