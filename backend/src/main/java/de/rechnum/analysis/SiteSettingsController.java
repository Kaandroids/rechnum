package de.rechnum.analysis;

import de.rechnum.identity.AccessTokenClaims;
import de.rechnum.organization.Permission;
import de.rechnum.organization.RequiresPermission;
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
import java.util.UUID;
import org.springframework.http.ProblemDetail;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The organization's sites in its settings (#442): every member reads them, owners and admins change them. Every change
 * answers with all sites as they now are, the head office first.
 */
@RestController
@Tag(name = "settings")
@RequestMapping("/api/organizations/current/settings/sites")
class SiteSettingsController {

    private final SiteSettings settings;

    SiteSettingsController(SiteSettings settings) {
        this.settings = settings;
    }

    @GetMapping
    @RequiresPermission(Permission.VIEW_ORGANIZATION)
    @Operation(summary = "List the organization's sites, the head office first")
    List<SiteSettings.Site> listSites() {
        return settings.read();
    }

    @PostMapping
    @RequiresPermission(Permission.UPDATE_ORGANIZATION)
    @Operation(summary = "Add a site; the first is the head office")
    @ApiResponse(responseCode = "200", description = "All sites as they now are")
    @ApiResponse(
            responseCode = "400",
            description = "No name, or a part too long, or not a German postcode",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "The organization has as many sites as it may",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    List<SiteSettings.Site> addSite(@RequestBody @Valid NewSite site, @AuthenticationPrincipal Jwt accessToken) {
        return settings.add(site.address(), AccessTokenClaims.userId(accessToken));
    }

    @PutMapping("/{siteId}")
    @RequiresPermission(Permission.UPDATE_ORGANIZATION)
    @Operation(summary = "Change a site's name and address")
    @ApiResponse(responseCode = "200", description = "All sites as they now are")
    @ApiResponse(
            responseCode = "400",
            description = "No name, or a part too long, or not a German postcode",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "404",
            description = "No such site, perhaps removed meanwhile",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    List<SiteSettings.Site> changeSite(
            @PathVariable UUID siteId, @RequestBody @Valid NewSite site, @AuthenticationPrincipal Jwt accessToken) {
        return settings.change(siteId, site.address(), AccessTokenClaims.userId(accessToken));
    }

    @PostMapping("/{siteId}/head-office")
    @RequiresPermission(Permission.UPDATE_ORGANIZATION)
    @Operation(summary = "Make a site the head office")
    @ApiResponse(responseCode = "200", description = "All sites as they now are")
    @ApiResponse(
            responseCode = "404",
            description = "No such site, perhaps removed meanwhile",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    List<SiteSettings.Site> makeHeadOffice(@PathVariable UUID siteId, @AuthenticationPrincipal Jwt accessToken) {
        return settings.makeHeadOffice(siteId, AccessTokenClaims.userId(accessToken));
    }

    @DeleteMapping("/{siteId}")
    @RequiresPermission(Permission.UPDATE_ORGANIZATION)
    @Operation(summary = "Remove a site other than the head office")
    @ApiResponse(responseCode = "200", description = "All sites as they now are")
    @ApiResponse(
            responseCode = "409",
            description = "The head office, which stays: another site is to be made the head office first",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "404",
            description = "No such site, perhaps removed meanwhile",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    List<SiteSettings.Site> removeSite(@PathVariable UUID siteId, @AuthenticationPrincipal Jwt accessToken) {
        return settings.remove(siteId, AccessTokenClaims.userId(accessToken));
    }

    /** Germany only for now: a postcode has five digits; the parts other than the name may be blank. */
    record NewSite(
            @NotBlank @Size(max = 200) String name,
            @NotNull @Size(max = 200) String street,
            @NotNull @Pattern(regexp = "^(\\d{5})?$") String postcode,
            @NotNull @Size(max = 100) String city) {

        SiteSettings.Address address() {
            return new SiteSettings.Address(name.strip(), street.strip(), postcode.strip(), city.strip());
        }
    }
}
