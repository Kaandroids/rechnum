package de.rechnum.organization;

import io.swagger.v3.oas.models.media.Schema;
import io.swagger.v3.oas.models.media.StringSchema;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
class OrganizationApiDocsConfiguration {

    // An open set (ADR 0026): clients ignore permissions they do not know, so a new one is no breaking change for a
    // frontend still open in a browser. The list stays in the spec as its own schema, for the client's type: a
    // permission removed or renamed fails the frontend's build instead of the API check.
    @Bean
    OpenApiCustomizer permissionsAreAnOpenSet() {
        return openApi -> {
            Schema<?> permissions = (Schema<?>) openApi.getComponents()
                    .getSchemas()
                    .get("UserOrganization")
                    .getProperties()
                    .get("permissions");
            Schema<?> permission = permissions.getItems();
            openApi.getComponents()
                    .addSchemas(
                            "Permission",
                            new StringSchema()
                                    ._enum(permission.getEnum().stream()
                                            .map(String::valueOf)
                                            .toList()));
            permission.setEnum(null);
            permission.setDescription("A permission; clients ignore those they do not know (ADR 0026)");
        };
    }
}
