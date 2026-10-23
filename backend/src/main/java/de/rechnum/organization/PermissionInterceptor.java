package de.rechnum.organization;

import de.rechnum.identity.WithoutOrganization;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.stereotype.Component;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;

/**
 * Checks the permission an endpoint declares before it runs (ADR 0022). Deny by default: an API endpoint that declares
 * neither a permission nor that it acts in no organization fails instead of running unchecked.
 */
@Component
class PermissionInterceptor implements HandlerInterceptor {

    private final CurrentOrganization currentOrganization;

    PermissionInterceptor(CurrentOrganization currentOrganization) {
        this.currentOrganization = currentOrganization;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (!(handler instanceof HandlerMethod endpoint)) {
            return true;
        }
        var required = endpoint.getMethodAnnotation(RequiresPermission.class);
        if (required == null) {
            if (actsInNoOrganization(endpoint)) {
                return true;
            }
            throw new IllegalStateException("Endpoint declares no permission: " + endpoint.getShortLogMessage());
        }
        if (!currentOrganization.get().permissions().contains(required.value())) {
            throw new PermissionDeniedException();
        }
        return true;
    }

    static boolean actsInNoOrganization(HandlerMethod endpoint) {
        return endpoint.hasMethodAnnotation(WithoutOrganization.class)
                || AnnotatedElementUtils.hasAnnotation(endpoint.getBeanType(), WithoutOrganization.class);
    }
}
