package de.rechnum.organization;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.cors.CorsUtils;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.resource.ResourceHttpRequestHandler;

/**
 * Checks the permission an endpoint declares before it runs (ADR 0022). Deny by default: an API handler that declares
 * nothing fails instead of running unchecked. {@link EndpointDeclarations} already stops the application from starting
 * with such an endpoint; this covers handlers registered any other way.
 */
@Component
class PermissionInterceptor implements HandlerInterceptor {

    private final CurrentOrganization currentOrganization;

    PermissionInterceptor(CurrentOrganization currentOrganization) {
        this.currentOrganization = currentOrganization;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        // A CORS preflight carries no credentials and runs no endpoint. Static resources hold no organization's
        // data; an unknown API path ends there and answers 404.
        if (CorsUtils.isPreFlightRequest(request) || handler instanceof ResourceHttpRequestHandler) {
            return true;
        }
        if (!(handler instanceof HandlerMethod endpoint)) {
            throw new IllegalStateException("API handler without declared permission: " + handler);
        }
        if (EndpointDeclarations.actsInNoOrganization(endpoint)) {
            return true;
        }
        var required = endpoint.getMethodAnnotation(RequiresPermission.class);
        if (required == null) {
            throw new IllegalStateException("Endpoint declares no permission: " + endpoint.getShortLogMessage());
        }
        if (!currentOrganization.get().permissions().contains(required.value())) {
            throw new PermissionDeniedException();
        }
        return true;
    }
}
