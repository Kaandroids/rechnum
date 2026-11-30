package de.rechnum.organization;

import de.rechnum.identity.AccessTokenClaims;
import de.rechnum.identity.WithoutOrganization;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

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
    @Operation(summary = "Set up an organization with what the analysis needs of it (ADR 0064)")
    @ApiResponse(responseCode = "201", description = "The organization, its creator the owner")
    @ApiResponse(
            responseCode = "400",
            description = "A part missing or refused by its setting's rules, or a type not open yet; nothing is set up",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    UserOrganization createOrganization(
            @Valid @RequestBody CreateOrganizationRequest request, @AuthenticationPrincipal Jwt accessToken) {
        // Advisor and bookkeeping firms come with mandates (ADR 0021): shown in the setup, not open yet.
        if (request.type() != null && request.type() != Kind.COMPANY) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Only companies can be set up for now");
        }
        return organizations.create(AccessTokenClaims.userId(accessToken), request.name(), request.setup());
    }

    // The organization selected in the access token, with the user's role and permissions there.
    @GetMapping("/current")
    @RequiresPermission(Permission.VIEW_ORGANIZATION)
    UserOrganization currentOrganization() {
        return currentOrganization.get();
    }

    /**
     * A new organization. The parts beside the name are optional until the setup page sends them (#516); then the head
     * office and a line of business are required (ADR 0064).
     */
    // TODO(#516): require the head office and at least one line of business once the setup page sends them.
    record CreateOrganizationRequest(
            @NotBlank @Size(max = 200) String name,

            @Schema(
                    types = {"string", "null"},
                    description = "Left out, a company")
            @Nullable
            Kind type,

            @Schema(types = {"object", "null"}) @Valid @Nullable
            HeadOffice headOffice,

            @Schema(types = {"array", "null"}) @Size(max = 30) @Nullable
            List<@Valid LineOfBusiness> linesOfBusiness,

            @Schema(
                    types = {"integer", "null"},
                    description = "The index of the main one; left out, the first")
            @Nullable
            Integer mainLineOfBusiness,

            @Schema(types = {"object", "null"}) @Valid @Nullable
            TaxIds taxIds) {

        OrganizationService.Setup setup() {
            return new OrganizationService.Setup(
                    headOffice == null
                            ? null
                            : new OrganizationSetUp.HeadOffice(
                                    headOffice.street().strip(),
                                    headOffice.postcode().strip(),
                                    headOffice.city().strip()),
                    linesOfBusiness == null
                            ? List.of()
                            : linesOfBusiness.stream()
                                    .map(line -> new OrganizationSetUp.LineOfBusiness(line.code(), line.own()))
                                    .toList(),
                    mainLineOfBusiness,
                    taxIds == null
                            ? null
                            : new OrganizationSetUp.TaxIds(taxIds.vatId(), taxIds.taxNumber(), taxIds.smallBusiness()));
        }
    }

    /** What an organization is (ADR 0021); only a company can be set up for now. */
    enum Kind {
        COMPANY,
        ADVISOR_FIRM,
        BOOKKEEPING_FIRM
    }

    /** In Germany, as every site for now: a whole address, as invoices to the organization print it. */
    record HeadOffice(
            @NotBlank @Size(max = 200) String street,
            @NotNull @Pattern(regexp = "^\\s*\\d{5}\\s*$") String postcode,
            @NotBlank @Size(max = 100) String city) {}

    /** From rechnum's list by its code, or in own words; the settings' rules judge it. */
    record LineOfBusiness(
            @Schema(types = {"string", "null"}) @Size(max = 40) @Nullable
            String code,

            @Schema(types = {"string", "null"}) @Size(max = 200) @Nullable
            String own) {}

    /** Blank is none; the small-business choice (§ 19 UStG) left out is no. */
    record TaxIds(
            @Schema(types = {"string", "null"}) @Size(max = 40) @Nullable
            String vatId,

            @Schema(types = {"string", "null"}) @Size(max = 40) @Nullable
            String taxNumber,

            @Schema(types = {"boolean", "null"}) @Nullable Boolean smallBusiness) {}
}
