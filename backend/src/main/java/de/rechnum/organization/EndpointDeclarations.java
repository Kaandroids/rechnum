package de.rechnum.organization;

import de.rechnum.identity.WithoutOrganization;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.ApplicationListener;
import org.springframework.context.event.ContextRefreshedEvent;
import org.springframework.stereotype.Component;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.mvc.method.RequestMappingInfo;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

/**
 * Deny by default (ADR 0022): the application does not start while one of its endpoints declares neither a permission
 * nor that it acts in no organization, or lies outside {@code /api}, where {@link PermissionInterceptor} does not run.
 */
@Component
class EndpointDeclarations implements ApplicationListener<ContextRefreshedEvent> {

    private static final String API = "/api/";

    private final RequestMappingHandlerMapping endpoints;

    EndpointDeclarations(@Qualifier("requestMappingHandlerMapping") RequestMappingHandlerMapping endpoints) {
        this.endpoints = endpoints;
    }

    @Override
    public void onApplicationEvent(ContextRefreshedEvent event) {
        var problems = problems(endpoints.getHandlerMethods());
        if (!problems.isEmpty()) {
            throw new IllegalStateException("Endpoints without a valid permission declaration: " + problems);
        }
    }

    // Framework endpoints such as the error page and the API docs are not checked.
    static List<String> problems(Map<RequestMappingInfo, HandlerMethod> endpoints) {
        var problems = new ArrayList<String>();
        endpoints.forEach((mapping, endpoint) -> {
            if (!endpoint.getBeanType().getPackageName().startsWith("de.rechnum")) {
                return;
            }
            var name = endpoint.getShortLogMessage();
            if (endpoint.hasMethodAnnotation(RequiresPermission.class) == actsInNoOrganization(endpoint)) {
                problems.add(name + " must declare either @RequiresPermission or @WithoutOrganization");
            }
            if (!mapping.getPatternValues().stream().allMatch(path -> path.startsWith(API))) {
                problems.add(name + " is outside " + API);
            }
        });
        return problems;
    }

    static boolean actsInNoOrganization(HandlerMethod endpoint) {
        return endpoint.hasMethodAnnotation(WithoutOrganization.class);
    }
}
