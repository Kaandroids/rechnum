package de.rechnum;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class RequestIdFilterTest {

    private final RequestIdFilter filter = new RequestIdFilter();

    @Test
    void takesTheTraceIdOfTheLoadBalancer() throws Exception {
        var request = new MockHttpServletRequest();
        request.addHeader("traceparent", "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01");

        assertThat(run(request)).isEqualTo("4bf92f3577b34da6a3ce929d0e0e4736");
    }

    @Test
    void takesAPlainRequestIdFromTheClient() throws Exception {
        var request = new MockHttpServletRequest();
        request.addHeader(RequestIdFilter.HEADER, "support-case-42");

        assertThat(run(request)).isEqualTo("support-case-42");
    }

    @Test
    void replacesARequestIdThatCouldForgeLogLines() throws Exception {
        var request = new MockHttpServletRequest();
        request.addHeader(RequestIdFilter.HEADER, "x\n{\"severity\":\"ERROR\"}");

        assertThat(run(request)).matches("[0-9a-f-]{36}");
    }

    @Test
    void generatesAnIdWhenThereIsNone() throws Exception {
        assertThat(run(new MockHttpServletRequest())).matches("[0-9a-f-]{36}");
    }

    @Test
    void returnsTheIdAndClearsTheLogContextAfterwards() throws Exception {
        var request = new MockHttpServletRequest();
        var response = new MockHttpServletResponse();
        var duringRequest = new AtomicReference<String>();

        filter.doFilter(request, response, (req, res) -> duringRequest.set(MDC.get(RequestIdFilter.MDC_KEY)));

        assertThat(response.getHeader(RequestIdFilter.HEADER)).isEqualTo(duringRequest.get());
        assertThat(MDC.get(RequestIdFilter.MDC_KEY)).isNull();
    }

    private String run(MockHttpServletRequest request) throws Exception {
        var response = new MockHttpServletResponse();
        filter.doFilter(request, response, new MockFilterChain());
        return response.getHeader(RequestIdFilter.HEADER);
    }
}
