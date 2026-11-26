package de.rechnum.analysis;

import de.rechnum.analysis.LinesOfBusinessSettings.Line;
import de.rechnum.identity.AccessTokenClaims;
import de.rechnum.organization.Permission;
import de.rechnum.organization.RequiresPermission;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;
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
 * The organization's chart of accounts and lines of business in its settings (#445): every member reads them, owners
 * and admins change them.
 */
@RestController
@Tag(name = "settings")
@RequestMapping("/api/organizations/current/settings")
class AccountingSettingsController {

    private final ChartSettings charts;
    private final LinesOfBusinessSettings linesOfBusiness;

    AccountingSettingsController(ChartSettings charts, LinesOfBusinessSettings linesOfBusiness) {
        this.charts = charts;
        this.linesOfBusiness = linesOfBusiness;
    }

    @GetMapping("/chart")
    @RequiresPermission(Permission.VIEW_ORGANIZATION)
    @Operation(summary = "Read the organization's chart of accounts")
    ChartSettings.OrganizationChart readChart() {
        return charts.read();
    }

    @PutMapping("/chart")
    @RequiresPermission(Permission.UPDATE_ORGANIZATION)
    @Operation(summary = "Choose the chart of accounts the organization uses: a standard or one of its copies")
    @ApiResponse(responseCode = "200", description = "The chart as kept")
    @ApiResponse(
            responseCode = "400",
            description = "Neither or both of a standard and a copy, or a standard that cannot be chosen yet (SKR 04)",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    ChartSettings.OrganizationChart changeChart(
            @RequestBody @Valid NewChart chart, @AuthenticationPrincipal Jwt accessToken) {
        return charts.change(chart.chart(), chart.copy(), AccessTokenClaims.userId(accessToken));
    }

    @GetMapping("/lines-of-business")
    @RequiresPermission(Permission.VIEW_ORGANIZATION)
    @Operation(summary = "Read the organization's lines of business")
    LinesOfBusinessSettings.LinesOfBusiness readLinesOfBusiness() {
        return linesOfBusiness.read();
    }

    @PutMapping("/lines-of-business")
    @RequiresPermission(Permission.UPDATE_ORGANIZATION)
    @Operation(summary = "Set the organization's lines of business and the main one")
    @ApiResponse(responseCode = "200", description = "The lines of business as kept")
    @ApiResponse(
            responseCode = "400",
            description = "A line twice, own words blank or too long, too many, or a main one that is none of them",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    LinesOfBusinessSettings.LinesOfBusiness changeLinesOfBusiness(
            @RequestBody @Valid NewLinesOfBusiness lines, @AuthenticationPrincipal Jwt accessToken) {
        return linesOfBusiness.change(lines.lines(), lines.main(), AccessTokenClaims.userId(accessToken));
    }

    /**
     * @param chart a standard to use
     * @param copy the id of one of the organization's copies to use, in place of a standard
     */
    record NewChart(
            @Schema(types = {"string", "null"}) ChartSettings.@Nullable Chart chart,

            @Schema(
                    types = {"string", "null"},
                    format = "uuid")
            @Nullable
            UUID copy) {}

    record NewLinesOfBusiness(
            @NotNull @Size(max = LinesOfBusinessSettings.MOST)
            List<@NotNull @Valid Line> lines,

            @Schema(types = {"integer", "null"}) @Nullable Integer main) {}
}
