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
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.http.ProblemDetail;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** The organization's thresholds in its settings (#386): every member reads them, owners and admins change them. */
@RestController
@Tag(name = "settings")
@RequestMapping("/api/organizations/current/settings/thresholds")
class ThresholdSettingsController {

    private final ThresholdSettings settings;

    ThresholdSettingsController(ThresholdSettings settings) {
        this.settings = settings;
    }

    @GetMapping
    @RequiresPermission(Permission.VIEW_ORGANIZATION)
    @Operation(summary = "Read the organization's confidence thresholds")
    ThresholdSettings.Thresholds readThresholds() {
        return settings.read();
    }

    @PutMapping
    @RequiresPermission(Permission.UPDATE_ORGANIZATION)
    @Operation(summary = "Set the organization's confidence thresholds, for invoices analysed afterwards")
    @ApiResponse(responseCode = "200", description = "The thresholds in force now")
    @ApiResponse(
            responseCode = "400",
            description = "Not a whole percentage from 1 to 100, or the minimum is above the average",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    ThresholdSettings.Thresholds changeThresholds(
            @RequestBody @Valid NewThresholds thresholds, @AuthenticationPrincipal Jwt accessToken) {
        return settings.change(thresholds.average(), thresholds.minimum(), AccessTokenClaims.userId(accessToken));
    }

    /** In whole percent. */
    record NewThresholds(
            @Min(1) @Max(100) int average, @Min(1) @Max(100) int minimum) {}
}
