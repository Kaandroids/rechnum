package de.rechnum.identity;

import de.rechnum.identity.SessionService.IssuedTokens;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import java.time.Instant;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/auth")
class LoginController {

    // The __Secure- prefix makes browsers reject the cookie unless it is set with Secure over HTTPS.
    static final String REFRESH_COOKIE = "__Secure-refresh_token";

    // The browser sends the cookie only to the refresh endpoint (ADR 0006, ADR 0010).
    static final String REFRESH_COOKIE_PATH = "/api/auth/refresh";

    private final LoginService login;

    LoginController(LoginService login) {
        this.login = login;
    }

    @PostMapping("/login")
    ResponseEntity<LoginResponse> login(@Valid @RequestBody LoginRequest request) {
        var tokens = login.login(request.email(), request.password());
        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, refreshCookie(tokens).toString())
                .body(LoginResponse.authenticated(tokens.accessToken()));
    }

    // HttpOnly keeps the refresh token away from scripts, so an XSS cannot steal it (ADR 0006).
    private static ResponseCookie refreshCookie(IssuedTokens tokens) {
        return ResponseCookie.from(REFRESH_COOKIE, tokens.refreshToken())
                .httpOnly(true)
                .secure(true)
                .sameSite("Strict")
                .path(REFRESH_COOKIE_PATH)
                .maxAge(Duration.between(Instant.now(), tokens.refreshTokenExpiresAt()))
                .build();
    }

    // The 128 character limit also bounds the Argon2 work a single request can cause.
    record LoginRequest(
            @NotBlank @Size(max = 254) String email,
            @NotNull @Size(max = 128) String password) {}

    // The status lets a later MFA step (#20) answer MFA_REQUIRED without breaking existing clients.
    record LoginResponse(Status status, String accessToken, long expiresIn) {

        static LoginResponse authenticated(String accessToken) {
            return new LoginResponse(Status.AUTHENTICATED, accessToken, AccessTokens.VALIDITY.toSeconds());
        }
    }

    enum Status {
        AUTHENTICATED
    }
}
