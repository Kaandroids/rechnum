package de.rechnum.identity;

import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

// Signing in and selecting an organization come before acting in one (ADR 0022).
@Tag(name = "auth")
@WithoutOrganization
@RestController
@RequestMapping("/api/auth")
class OrganizationSelectionController {

    private final SessionService sessions;

    OrganizationSelectionController(SessionService sessions) {
        this.sessions = sessions;
    }

    // Authenticated by the access token of the tab that switches; other tabs keep theirs (ADR 0019).
    @PostMapping("/organization")
    SelectOrganizationResponse selectOrganization(
            @Valid @RequestBody SelectOrganizationRequest request, @AuthenticationPrincipal Jwt accessToken) {
        var token = sessions.selectOrganization(accessToken, request.organizationId());
        return new SelectOrganizationResponse(
                token.accessToken(), token.lifetime().toSeconds());
    }

    record SelectOrganizationRequest(@NotNull UUID organizationId) {}

    record SelectOrganizationResponse(String accessToken, long expiresIn) {}
}
