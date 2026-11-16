package de.rechnum.organization;

import de.rechnum.identity.AccessTokenClaims;
import de.rechnum.identity.NewPassword;
import de.rechnum.identity.PersonName;
import de.rechnum.identity.PersonNamePart;
import de.rechnum.identity.SpreadsheetSafe;
import de.rechnum.identity.WithoutOrganization;
import de.rechnum.organization.InvitationService.InvitationPreview;
import de.rechnum.ratelimit.ClientAddresses;
import de.rechnum.ratelimit.RateLimiter;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.jspecify.annotations.Nullable;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

// The invitee's side, reached through the emailed link. The token travels in the body, not the URL, so it does not end
// up in access logs. Only accepting needs an account; the other endpoints are public.
@Tag(name = "invitations")
@RestController
@RequestMapping("/api/invitations")
class InvitationLinkController {

    private final InvitationService invitations;
    private final RateLimiter rateLimiter;

    InvitationLinkController(InvitationService invitations, RateLimiter rateLimiter) {
        this.invitations = invitations;
        this.rateLimiter = rateLimiter;
    }

    @PostMapping("/preview")
    @WithoutOrganization
    InvitationPreview previewInvitation(
            @Valid @RequestBody InvitationTokenRequest request, HttpServletRequest httpRequest) {
        limit(httpRequest);
        return invitations.preview(request.token());
    }

    @PostMapping("/accept")
    @WithoutOrganization
    UserOrganization acceptInvitation(
            @Valid @RequestBody InvitationTokenRequest request,
            @AuthenticationPrincipal Jwt accessToken,
            HttpServletRequest httpRequest) {
        limit(httpRequest);
        return invitations.accept(request.token(), AccessTokenClaims.userId(accessToken));
    }

    /**
     * Creates the account, joins the organization and signs the invitee in (ADR 0023). The session comes as the refresh
     * cookie only, with no body, so clients that do not use it yet keep working.
     */
    @PostMapping("/register")
    @WithoutOrganization
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void registerThroughInvitation(
            @Valid @RequestBody InvitationRegisterRequest request,
            HttpServletRequest httpRequest,
            HttpServletResponse httpResponse) {
        limit(httpRequest);
        try {
            var refreshCookie = invitations.register(
                    request.token(), request.password(), new PersonName(request.firstName(), request.lastName()));
            httpResponse.addHeader(HttpHeaders.SET_COOKIE, refreshCookie);
        } catch (DataIntegrityViolationException e) {
            // A concurrent registration created the account first.
            throw new AccountExistsException();
        }
    }

    @PostMapping("/decline")
    @WithoutOrganization
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void declineInvitation(@Valid @RequestBody InvitationTokenRequest request, HttpServletRequest httpRequest) {
        limit(httpRequest);
        invitations.decline(request.token());
    }

    private void limit(HttpServletRequest httpRequest) {
        rateLimiter.consume(InvitationRateLimits.INVITATION_LINK_PER_IP, ClientAddresses.of(httpRequest));
    }

    record InvitationTokenRequest(@NotBlank @Size(max = 64) String token) {}

    record InvitationRegisterRequest(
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
