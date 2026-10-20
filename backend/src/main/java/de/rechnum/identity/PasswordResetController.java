package de.rechnum.identity;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/auth")
class PasswordResetController {

    private final PasswordResetService passwordReset;

    PasswordResetController(PasswordResetService passwordReset) {
        this.passwordReset = passwordReset;
    }

    @PostMapping("/request-password-reset")
    @ResponseStatus(HttpStatus.ACCEPTED)
    void requestReset(@Valid @RequestBody RequestPasswordResetRequest request) {
        passwordReset.requestReset(request.email());
    }

    // Does not log the user in: the reset link alone must not be enough to start a session.
    @PostMapping("/reset-password")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void resetPassword(@Valid @RequestBody ResetPasswordRequest request) {
        passwordReset.resetPassword(request.token(), request.password());
    }

    record RequestPasswordResetRequest(
            @NotBlank @Email @Size(max = 254) String email) {}

    // Password rules follow NIST SP 800-63B (ADR 0006): length only, no composition rules.
    record ResetPasswordRequest(
            @NotBlank @Size(max = 64) String token,
            @NotNull @Size(min = 12, max = 128) String password) {}
}
