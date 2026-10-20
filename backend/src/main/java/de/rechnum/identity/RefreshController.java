package de.rechnum.identity;

import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.CookieValue;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/auth")
class RefreshController {

    private final SessionService sessions;
    private final TrustedOrigin trustedOrigin;

    RefreshController(SessionService sessions, TrustedOrigin trustedOrigin) {
        this.sessions = sessions;
        this.trustedOrigin = trustedOrigin;
    }

    // A failed refresh leaves the cookie alone: when tabs refresh at once, the losing request must not
    // delete the new cookie that the winning request has just set (ADR 0011).
    @PostMapping("/refresh")
    ResponseEntity<RefreshResponse> refresh(
            @RequestHeader(name = HttpHeaders.ORIGIN, required = false) @Nullable String origin,
            @CookieValue(name = RefreshCookie.NAME, required = false) @Nullable String refreshToken) {
        // Checked first, so a request from a foreign page cannot use the cookie at all (ADR 0009).
        if (!trustedOrigin.matches(origin)) {
            throw new UntrustedOriginException();
        }
        if (refreshToken == null) {
            throw new InvalidRefreshTokenException();
        }

        var tokens = sessions.refresh(refreshToken);
        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, RefreshCookie.of(tokens).toString())
                .body(new RefreshResponse(tokens.accessToken(), AccessTokens.VALIDITY.toSeconds()));
    }

    record RefreshResponse(String accessToken, long expiresIn) {}
}
