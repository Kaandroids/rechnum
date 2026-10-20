package de.rechnum.identity;

import de.rechnum.ratelimit.ClientAddresses;
import de.rechnum.ratelimit.RateLimiter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "auth")
@RestController
@RequestMapping("/api/auth")
class RegistrationController {

    private final RegistrationService registration;
    private final RateLimiter rateLimiter;

    RegistrationController(RegistrationService registration, RateLimiter rateLimiter) {
        this.registration = registration;
        this.rateLimiter = rateLimiter;
    }

    @PostMapping("/register")
    @ResponseStatus(HttpStatus.ACCEPTED)
    void register(@Valid @RequestBody RegisterRequest request, HttpServletRequest httpRequest) {
        rateLimiter.consume(AuthRateLimits.REGISTER_PER_IP, ClientAddresses.of(httpRequest));
        rateLimiter.consume(AuthRateLimits.REGISTER_PER_EMAIL, EmailAddresses.normalize(request.email()));
        registration.register(request.email());
    }

    @PostMapping("/complete-registration")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void completeRegistration(@Valid @RequestBody CompleteRegistrationRequest request, HttpServletRequest httpRequest) {
        rateLimiter.consume(AuthRateLimits.COMPLETE_REGISTRATION_PER_IP, ClientAddresses.of(httpRequest));
        try {
            registration.completeRegistration(request.token(), request.password());
        } catch (DataIntegrityViolationException e) {
            // A concurrent request completed a registration for the same email first.
            throw new InvalidTokenException();
        }
    }

    record RegisterRequest(@NotBlank @Email @Size(max = 254) String email) {}

    // Password rules follow NIST SP 800-63B (ADR 0006): length only, no composition rules.
    record CompleteRegistrationRequest(
            @NotBlank @Size(max = 64) String token,
            @NotNull @Size(min = 12, max = 128) String password) {}
}
