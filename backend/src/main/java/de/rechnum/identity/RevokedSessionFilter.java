package de.rechnum.identity;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.InvalidBearerTokenException;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.oauth2.server.resource.web.BearerTokenAuthenticationEntryPoint;
import org.springframework.web.filter.OncePerRequestFilter;
import tools.jackson.databind.json.JsonMapper;

/**
 * Rejects access tokens of revoked sessions (ADR 0012). A signed token stays valid until it expires, so logout and
 * session revocation only take effect through this check.
 */
// Not a bean: Spring Boot would register it a second time as a servlet filter outside the security chain.
class RevokedSessionFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(RevokedSessionFilter.class);

    private final RevokedSessions revokedSessions;
    private final JsonMapper jsonMapper;
    private final BearerTokenAuthenticationEntryPoint entryPoint = new BearerTokenAuthenticationEntryPoint();

    RevokedSessionFilter(RevokedSessions revokedSessions, JsonMapper jsonMapper) {
        this.revokedSessions = revokedSessions;
        this.jsonMapper = jsonMapper;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        if (!(SecurityContextHolder.getContext().getAuthentication() instanceof JwtAuthenticationToken token)) {
            chain.doFilter(request, response);
            return;
        }

        boolean revoked;
        try {
            revoked = revokedSessions.contains(token.getToken().getClaimAsString(AccessTokens.SESSION_ID_CLAIM));
        } catch (DataAccessException e) {
            // Fail closed (ADR 0012): without the check, a logged-out token could pass.
            log.error("Could not check for revoked sessions", e);
            writeServiceUnavailable(response);
            return;
        }

        if (revoked) {
            SecurityContextHolder.clearContext();
            entryPoint.commence(request, response, new InvalidBearerTokenException("Session has been revoked"));
            return;
        }
        chain.doFilter(request, response);
    }

    private void writeServiceUnavailable(HttpServletResponse response) throws IOException {
        var status = HttpStatus.SERVICE_UNAVAILABLE;
        response.setStatus(status.value());
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        jsonMapper.writeValue(
                response.getOutputStream(),
                ProblemDetail.forStatusAndDetail(status, "Service temporarily unavailable"));
    }
}
