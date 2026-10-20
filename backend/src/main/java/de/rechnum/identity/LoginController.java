package de.rechnum.identity;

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

@RestController
@RequestMapping("/api/auth")
class LoginController {

    private final LoginService login;

    LoginController(LoginService login) {
        this.login = login;
    }

    @PostMapping("/login")
    ResponseEntity<LoginResponse> login(@Valid @RequestBody LoginRequest request) {
        var tokens = login.login(request.email(), request.password());
        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, RefreshCookie.of(tokens).toString())
                .body(LoginResponse.authenticated(tokens.accessToken()));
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
