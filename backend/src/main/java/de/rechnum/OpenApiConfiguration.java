package de.rechnum;

import io.swagger.v3.oas.models.Components;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.media.Schema;
import io.swagger.v3.oas.models.security.SecurityRequirement;
import io.swagger.v3.oas.models.security.SecurityScheme;
import io.swagger.v3.oas.models.servers.Server;
import java.util.List;
import java.util.TreeSet;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
class OpenApiConfiguration {

    static final String BEARER_AUTH = "bearerAuth";

    // The spec is committed (ADR 0002), so it must not depend on the host that served it: the frontend
    // calls the API on its own origin.
    @Bean
    OpenAPI openApi() {
        return new OpenAPI()
                .info(new Info().title("rechnum API").version("1"))
                .servers(List.of(new Server().url("/")))
                .components(new Components()
                        .addSecuritySchemes(
                                BEARER_AUTH,
                                new SecurityScheme()
                                        .type(SecurityScheme.Type.HTTP)
                                        .scheme("bearer")
                                        .bearerFormat("JWT")))
                .addSecurityItem(new SecurityRequirement().addList(BEARER_AUTH));
    }

    // springdoc only marks validated fields as required, so every response field would be optional in
    // the generated client. A DTO field is always present in the JSON; one that can be null must say so
    // with @Schema(types = {"<type>", "null"}).
    @Bean
    OpenApiCustomizer propertiesAreRequiredUnlessNullable() {
        return openApi ->
                openApi.getComponents().getSchemas().values().forEach(OpenApiConfiguration::requireProperties);
    }

    private static void requireProperties(Schema<?> schema) {
        if (schema.getProperties() == null) {
            return;
        }
        var required = new TreeSet<String>(schema.getRequired() == null ? List.of() : schema.getRequired());
        schema.getProperties().forEach((name, property) -> {
            if (!isNullable(property)) {
                required.add(name);
            } else if (property.getEnum() != null && !property.getEnum().contains(null)) {
                // JSON Schema checks the enum apart from the type: a null it does not list is refused.
                @SuppressWarnings("unchecked")
                var values = (Schema<Object>) property;
                values.addEnumItemObject(null);
            }
        });
        schema.setRequired(List.copyOf(required));
    }

    private static boolean isNullable(Schema<?> property) {
        return Boolean.TRUE.equals(property.getNullable())
                || (property.getTypes() != null && property.getTypes().contains("null"));
    }
}
