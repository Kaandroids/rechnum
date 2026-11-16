package de.rechnum.organization;

import de.rechnum.identity.AccessTokenClaims;
import de.rechnum.identity.SpreadsheetSafe;
import de.rechnum.identity.WithoutOrganization;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "organizations")
@RestController
@RequestMapping("/api/organizations")
class OrganizationController {

    private final OrganizationService organizations;
    private final CurrentOrganization currentOrganization;

    OrganizationController(OrganizationService organizations, CurrentOrganization currentOrganization) {
        this.organizations = organizations;
        this.currentOrganization = currentOrganization;
    }

    // Listing and creating need no selected organization: a user does both before choosing one (ADR 0019).
    @GetMapping
    @WithoutOrganization
    List<UserOrganization> listOrganizations(@AuthenticationPrincipal Jwt accessToken) {
        return organizations.organizationsOf(AccessTokenClaims.userId(accessToken));
    }

    @PostMapping
    @WithoutOrganization
    @ResponseStatus(HttpStatus.CREATED)
    UserOrganization createOrganization(
            @Valid @RequestBody CreateOrganizationRequest request, @AuthenticationPrincipal Jwt accessToken) {
        return organizations.create(AccessTokenClaims.userId(accessToken), request.name());
    }

    // The organization selected in the access token, with the user's role and permissions there.
    @GetMapping("/current")
    @RequiresPermission(Permission.VIEW_ORGANIZATION)
    UserOrganization currentOrganization() {
        return currentOrganization.get();
    }

    record CreateOrganizationRequest(
            @NotBlank @Size(max = 200) @SpreadsheetSafe String name) {}
}
