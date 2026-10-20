package de.rechnum.identity;

import io.swagger.v3.oas.models.PathItem;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
class AuthApiDocsConfiguration {

    // The spec requires a bearer token everywhere by default; the public auth endpoints are exempt,
    // so the generated client does not send one there.
    @Bean
    OpenApiCustomizer publicAuthEndpointsNeedNoToken() {
        return openApi -> Arrays.stream(SecurityConfiguration.PUBLIC_AUTH_ENDPOINTS)
                .map(openApi.getPaths()::get)
                .filter(Objects::nonNull)
                .map(PathItem::getPost)
                .filter(Objects::nonNull)
                .forEach(operation -> operation.setSecurity(List.of()));
    }
}
