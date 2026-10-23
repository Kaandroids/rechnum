package de.rechnum.organization;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.HttpRequestHandler;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.resource.ResourceHttpRequestHandler;

// Deny by default for handlers that EndpointDeclarations cannot see at startup (ADR 0022).
class PermissionInterceptorTest {

    private final CurrentOrganization currentOrganization = mock(CurrentOrganization.class);
    private final PermissionInterceptor interceptor = new PermissionInterceptor(currentOrganization);

    @Test
    void aHandlerOtherThanAnEndpointIsRejected() {
        HttpRequestHandler handler = (request, response) -> {};

        assertThatThrownBy(() -> interceptor.preHandle(get(), new MockHttpServletResponse(), handler))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void anUndeclaredEndpointIsRejected() throws NoSuchMethodException {
        var endpoint = new HandlerMethod(new Samples(), Samples.class.getDeclaredMethod("undeclared"));

        assertThatThrownBy(() -> interceptor.preHandle(get(), new MockHttpServletResponse(), endpoint))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Endpoint declares no permission");
    }

    @Test
    void aCorsPreflightPasses() {
        var preflight = new MockHttpServletRequest("OPTIONS", "/api/samples");
        preflight.addHeader(HttpHeaders.ORIGIN, "https://example.com");
        preflight.addHeader(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST");

        assertThat(interceptor.preHandle(preflight, new MockHttpServletResponse(), new Object()))
                .isTrue();
        verifyNoInteractions(currentOrganization);
    }

    // Where an unknown API path ends, so that it answers 404.
    @Test
    void staticResourcesPass() {
        assertThat(interceptor.preHandle(get(), new MockHttpServletResponse(), new ResourceHttpRequestHandler()))
                .isTrue();
    }

    private static MockHttpServletRequest get() {
        return new MockHttpServletRequest("GET", "/api/samples");
    }

    static class Samples {

        void undeclared() {}
    }
}
