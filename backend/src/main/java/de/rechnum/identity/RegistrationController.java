package de.rechnum.identity;

import de.rechnum.ratelimit.ClientAddresses;
import de.rechnum.ratelimit.RateLimiter;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.jspecify.annotations.Nullable;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpHeaders;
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
    @WithoutOrganization
    @ResponseStatus(HttpStatus.ACCEPTED)
    void register(@Valid @RequestBody RegisterRequest request, HttpServletRequest httpRequest) {
        rateLimiter.consume(AuthRateLimits.REGISTER_PER_IP, ClientAddresses.of(httpRequest));
        rateLimiter.consume(AuthRateLimits.REGISTER_PER_EMAIL, EmailAddresses.normalize(request.email()));
        registration.register(request.email());
    }

    @PostMapping("/registration-preview")
    @WithoutOrganization
    RegistrationPreview previewRegistration(
            @Valid @RequestBody RegistrationTokenRequest request, HttpServletRequest httpRequest) {
        rateLimiter.consume(AuthRateLimits.COMPLETE_REGISTRATION_PER_IP, ClientAddresses.of(httpRequest));
        return new RegistrationPreview(registration.emailFor(request.token()));
    }

    /**
     * Creates the account and signs the user in (#219). The session comes as the refresh cookie only, with no body, so
     * clients that do not use it yet keep working; the client gets its access token with a refresh.
     */
    @PostMapping("/complete-registration")
    @WithoutOrganization
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void completeRegistration(
            @Valid @RequestBody CompleteRegistrationRequest request,
            HttpServletRequest httpRequest,
            HttpServletResponse httpResponse) {
        rateLimiter.consume(AuthRateLimits.COMPLETE_REGISTRATION_PER_IP, ClientAddresses.of(httpRequest));
        try {
            var tokens = registration.completeRegistration(
                    request.token(), request.password(), new PersonName(request.firstName(), request.lastName()));
            httpResponse.addHeader(
                    HttpHeaders.SET_COOKIE, RefreshCookie.of(tokens).toString());
        } catch (DataIntegrityViolationException e) {
            // A concurrent request completed a registration for the same email first.
            throw new InvalidTokenException();
        }
    }

    record RegisterRequest(
            @NotBlank @Email @Size(max = 254) @SpreadsheetSafe
            String email) {}

    record RegistrationTokenRequest(
            @NotBlank @Size(max = 64) String token) {}

    record RegistrationPreview(String email) {}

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
            @SpreadsheetSafe
            String firstName,

            @Schema(
                    types = {"string", "null"},
                    maxLength = PersonName.MAX_LENGTH)
            @Nullable
            @PersonNamePart
            @SpreadsheetSafe
            String lastName) {}
}
