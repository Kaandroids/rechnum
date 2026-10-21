package de.rechnum.organization;

import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

// Needs no selected organization (ADR 0019): a user lists and creates organizations before choosing one.
@Tag(name = "organizations")
@RestController
@RequestMapping("/api/organizations")
class OrganizationController {

    private final OrganizationService organizations;

    OrganizationController(OrganizationService organizations) {
        this.organizations = organizations;
    }

    @GetMapping
    List<UserOrganization> listOrganizations(@AuthenticationPrincipal Jwt accessToken) {
        return organizations.organizationsOf(userId(accessToken));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    UserOrganization createOrganization(
            @Valid @RequestBody CreateOrganizationRequest request, @AuthenticationPrincipal Jwt accessToken) {
        return organizations.create(userId(accessToken), request.name());
    }

    private static UUID userId(Jwt accessToken) {
        return UUID.fromString(accessToken.getSubject());
    }

    record CreateOrganizationRequest(
            @NotBlank @Size(max = 200) String name) {}
}
