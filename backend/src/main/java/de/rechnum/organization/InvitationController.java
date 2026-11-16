package de.rechnum.organization;

import de.rechnum.identity.AccessTokenClaims;
import de.rechnum.identity.EmailAddresses;
import de.rechnum.identity.SpreadsheetSafe;
import de.rechnum.organization.InvitationService.OpenInvitation;
import de.rechnum.ratelimit.RateLimiter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

// The selected organization's invitations. Inviting an owner, or touching an owner's invitation, also needs the
// permission to manage owners.
@Tag(name = "invitations")
@RestController
@RequestMapping("/api/organizations/current/invitations")
class InvitationController {

    private final InvitationService invitations;
    private final CurrentOrganization currentOrganization;
    private final RateLimiter rateLimiter;

    InvitationController(
            InvitationService invitations, CurrentOrganization currentOrganization, RateLimiter rateLimiter) {
        this.invitations = invitations;
        this.currentOrganization = currentOrganization;
        this.rateLimiter = rateLimiter;
    }

    @PostMapping
    @RequiresPermission(Permission.MANAGE_MEMBERS)
    @ResponseStatus(HttpStatus.ACCEPTED)
    void invite(@Valid @RequestBody InviteRequest request, @AuthenticationPrincipal Jwt accessToken) {
        var inviterId = AccessTokenClaims.userId(accessToken);
        rateLimiter.consume(InvitationRateLimits.INVITE_PER_USER, inviterId.toString());
        rateLimiter.consume(InvitationRateLimits.INVITE_PER_EMAIL, EmailAddresses.normalize(request.email()));
        invitations.invite(inviterId, currentOrganization.get(), request.email(), request.role());
    }

    @GetMapping
    @RequiresPermission(Permission.MANAGE_MEMBERS)
    List<OpenInvitation> listInvitations() {
        return invitations.openInvitations(currentOrganization.get().id());
    }

    // Per user only: the limit per user already bounds how often one address gets the email.
    @PostMapping("/{invitationId}/resend")
    @RequiresPermission(Permission.MANAGE_MEMBERS)
    @ResponseStatus(HttpStatus.ACCEPTED)
    void resendInvitation(@PathVariable UUID invitationId, @AuthenticationPrincipal Jwt accessToken) {
        var inviterId = AccessTokenClaims.userId(accessToken);
        rateLimiter.consume(InvitationRateLimits.INVITE_PER_USER, inviterId.toString());
        invitations.resend(inviterId, currentOrganization.get(), invitationId);
    }

    @DeleteMapping("/{invitationId}")
    @RequiresPermission(Permission.MANAGE_MEMBERS)
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void revokeInvitation(@PathVariable UUID invitationId, @AuthenticationPrincipal Jwt accessToken) {
        invitations.revoke(AccessTokenClaims.userId(accessToken), currentOrganization.get(), invitationId);
    }

    record InviteRequest(
            @NotBlank @Email @Size(max = 254) @SpreadsheetSafe
            String email,

            @NotNull Role role) {}
}
