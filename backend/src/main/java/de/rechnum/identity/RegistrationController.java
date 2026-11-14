package de.rechnum.identity;

import de.rechnum.ratelimit.ClientAddresses;
import de.rechnum.ratelimit.RateLimiter;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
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
    private final SessionService sessions;
    private final RateLimiter rateLimiter;

    RegistrationController(RegistrationService registration, SessionService sessions, RateLimiter rateLimiter) {
        this.registration = registration;
        this.sessions = sessions;
        this.rateLimiter = rateLimiter;
    }

    @PostMapping("/register")
    @WithoutOrganization
    @ResponseStatus(HttpStatus.ACCEPTED)
    void register(@Valid @RequestBody RegisterRequest request, HttpServletRequest httpRequest) {
        rateLimiter.consume(AuthRateLimits.REGISTER_PER_IP, ClientAddresses.of(httpRequest));
        rateLimiter.consume(AuthRateLimits.REGISTER_PER_EMAIL, EmailAddresses.normalize(request.email()));
        registration.register(request.email());
    }

    /**
     * Creates the account and signs the user in (#219): the link proved the mailbox and the password was chosen just
     * now, so asking for it again adds a step and no security. The session comes as the refresh cookie only, with no
     * body, so clients that do not use it yet keep working; the client gets its access token with a refresh.
     */
    @PostMapping("/complete-registration")
    @WithoutOrganization
    // Keeps the documented status in step with the one sent, so the API stays compatible.
    @ResponseStatus(HttpStatus.NO_CONTENT)
    ResponseEntity<Void> completeRegistration(
            @Valid @RequestBody CompleteRegistrationRequest request, HttpServletRequest httpRequest) {
        rateLimiter.consume(AuthRateLimits.COMPLETE_REGISTRATION_PER_IP, ClientAddresses.of(httpRequest));
        UUID userId;
        try {
            userId = registration.completeRegistration(
                    request.token(), request.password(), new PersonName(request.firstName(), request.lastName()));
        } catch (DataIntegrityViolationException e) {
            // A concurrent request completed a registration for the same email first. Caught here,
            // not in the service: the unique constraint only fails when the service's transaction
            // commits, after the method has returned.
            throw new InvalidTokenException();
        }
        // After the commit, so no session is started for an account a concurrent request beat.
        var tokens = sessions.start(userId);
        return ResponseEntity.noContent()
                .header(HttpHeaders.SET_COOKIE, RefreshCookie.of(tokens).toString())
                .build();
    }

    record RegisterRequest(@NotBlank @Email @Size(max = 254) String email) {}

    record CompleteRegistrationRequest(
            @NotBlank @Size(max = 64) String token,
            @NewPassword String password,
            // Optional in the API: accounts made before names were asked have none (#159), and the
            // client that does not send them yet keeps working.
            @Schema(
                    types = {"string", "null"},
                    maxLength = PersonName.MAX_LENGTH)
            @Nullable
            @PersonNamePart
            String firstName,

            @Schema(
                    types = {"string", "null"},
                    maxLength = PersonName.MAX_LENGTH)
            @Nullable
            @PersonNamePart
            String lastName) {}
}
