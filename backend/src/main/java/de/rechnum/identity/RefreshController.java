package de.rechnum.identity;

import de.rechnum.ratelimit.ClientAddresses;
import de.rechnum.ratelimit.RateLimiter;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.CookieValue;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

// Signing in and selecting an organization come before acting in one (ADR 0022).
@Tag(name = "auth")
@WithoutOrganization
@RestController
@RequestMapping("/api/auth")
class RefreshController {

    private final SessionService sessions;
    private final TrustedOrigin trustedOrigin;
    private final RateLimiter rateLimiter;

    RefreshController(SessionService sessions, TrustedOrigin trustedOrigin, RateLimiter rateLimiter) {
        this.sessions = sessions;
        this.trustedOrigin = trustedOrigin;
        this.rateLimiter = rateLimiter;
    }

    // A failed refresh leaves the cookie alone: when tabs refresh at once, the losing request must not
    // delete the new cookie that the winning request has just set (ADR 0011).
    @PostMapping("/refresh")
    ResponseEntity<RefreshResponse> refresh(
            // Set by the browser, not by the client code, so they stay out of the API docs.
            @Parameter(hidden = true) @RequestHeader(name = HttpHeaders.ORIGIN, required = false) @Nullable
                    String origin,
            @Parameter(hidden = true) @CookieValue(name = RefreshCookie.NAME, required = false) @Nullable
                    String refreshToken,
            @RequestBody(required = false) @Nullable RefreshRequest request,
            HttpServletRequest httpRequest) {
        // Checked first, so a request from a foreign page cannot use the cookie at all (ADR 0009).
        if (!trustedOrigin.matches(origin)) {
            throw new UntrustedOriginException();
        }
        // After the origin check, so a foreign page cannot use up the limit of its visitors.
        rateLimiter.consume(AuthRateLimits.REFRESH_PER_IP, ClientAddresses.of(httpRequest));
        if (refreshToken == null) {
            throw new InvalidRefreshTokenException();
        }

        var tokens = sessions.refresh(refreshToken, request == null ? null : request.organizationId());
        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, RefreshCookie.of(tokens).toString())
                .body(new RefreshResponse(tokens.accessToken(), AccessTokens.VALIDITY.toSeconds()));
    }

    // The organization the new access token acts in; without it, the token has none (ADR 0019).
    record RefreshRequest(
            @Schema(types = {"string", "null"}) @Nullable UUID organizationId) {}

    record RefreshResponse(String accessToken, long expiresIn) {}
}
