package de.rechnum.identity;

import de.rechnum.ratelimit.ClientAddresses;
import de.rechnum.ratelimit.RateLimiter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

// One tag for all auth endpoints, so the frontend gets a single AuthService.
// Signing in and selecting an organization come before acting in one (ADR 0022).
@Tag(name = "auth")
@WithoutOrganization
@RestController
@RequestMapping("/api/auth")
class LoginController {

    private final LoginService login;
    private final RateLimiter rateLimiter;

    LoginController(LoginService login, RateLimiter rateLimiter) {
        this.login = login;
        this.rateLimiter = rateLimiter;
    }

    @PostMapping("/login")
    ResponseEntity<LoginResponse> login(@Valid @RequestBody LoginRequest request, HttpServletRequest httpRequest) {
        // Checked before the password, so the limit also caps the Argon2 work per client.
        rateLimiter.consume(AuthRateLimits.LOGIN_PER_IP, ClientAddresses.of(httpRequest));
        var tokens = login.login(request.email(), request.password());
        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, RefreshCookie.of(tokens).toString())
                .body(LoginResponse.authenticated(tokens.accessToken()));
    }

    // The 128 character limit also bounds the Argon2 work a single request can cause.
    record LoginRequest(
            @NotBlank @Size(max = 254) String email,
            @NotNull @Size(max = NewPassword.MAX_LENGTH) String password) {}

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
