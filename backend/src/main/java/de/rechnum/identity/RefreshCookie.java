package de.rechnum.identity;

import de.rechnum.identity.SessionService.IssuedTokens;
import java.time.Duration;
import java.time.Instant;
import org.springframework.http.ResponseCookie;

final class RefreshCookie {

    // The __Secure- prefix makes browsers reject the cookie unless it is set with Secure over HTTPS.
    static final String NAME = "__Secure-refresh_token";

    // The browser sends the cookie only to the refresh endpoint (ADR 0006, ADR 0010).
    static final String PATH = "/api/auth/refresh";

    private RefreshCookie() {}

    static ResponseCookie of(IssuedTokens tokens) {
        return builder(tokens.refreshToken())
                .maxAge(Duration.between(Instant.now(), tokens.refreshTokenExpiresAt()))
                .build();
    }

    // Browsers only delete a cookie when name, path and attributes match the one they hold.
    static ResponseCookie cleared() {
        return builder("").maxAge(0).build();
    }

    // HttpOnly keeps the refresh token away from scripts, so an XSS cannot steal it (ADR 0006).
    private static ResponseCookie.ResponseCookieBuilder builder(String value) {
        return ResponseCookie.from(NAME, value)
                .httpOnly(true)
                .secure(true)
                .sameSite("Strict")
                .path(PATH);
    }
}
