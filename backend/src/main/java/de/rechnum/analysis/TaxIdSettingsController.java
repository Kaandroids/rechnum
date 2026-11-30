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
import jakarta.validation.constraints.Size;
import org.jspecify.annotations.Nullable;
import org.springframework.http.ProblemDetail;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The organization's tax ids in its settings (#442), and whether it is a small business under § 19 UStG (#514): every
 * member reads them, owners and admins change them.
 */
@RestController
@Tag(name = "settings")
@RequestMapping("/api/organizations/current/settings/tax-ids")
class TaxIdSettingsController {

    private final TaxIdSettings settings;

    TaxIdSettingsController(TaxIdSettings settings) {
        this.settings = settings;
    }

    @GetMapping
    @RequiresPermission(Permission.VIEW_ORGANIZATION)
    @Operation(summary = "Read the organization's tax ids and whether it is a small business")
    TaxIdSettings.OrganizationTaxIds readTaxIds() {
        return settings.read();
    }

    @PutMapping
    @RequiresPermission(Permission.UPDATE_ORGANIZATION)
    @Operation(summary = "Set the organization's tax ids, blank is none, and whether it is a small business")
    @ApiResponse(responseCode = "200", description = "The tax ids as kept")
    @ApiResponse(
            responseCode = "400",
            description = "Not a German VAT id, or not a German tax number",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    TaxIdSettings.OrganizationTaxIds changeTaxIds(
            @RequestBody @Valid NewTaxIds taxIds, @AuthenticationPrincipal Jwt accessToken) {
        return settings.change(
                taxIds.vatId(), taxIds.taxNumber(), taxIds.smallBusiness(), AccessTokenClaims.userId(accessToken));
    }

    record NewTaxIds(
            @Schema(types = {"string", "null"}) @Size(max = 40) @Nullable
            String vatId,

            @Schema(types = {"string", "null"}) @Size(max = 40) @Nullable
            String taxNumber,

            @Schema(
                    types = {"boolean", "null"},
                    description = "Whether it is a small business (§ 19 UStG); left out, it stays as it is")
            @Nullable
            Boolean smallBusiness) {}
}
