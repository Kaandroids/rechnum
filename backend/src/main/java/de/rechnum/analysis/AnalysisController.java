package de.rechnum.analysis;

import de.rechnum.identity.AccessTokenClaims;
import de.rechnum.organization.CurrentMember;
import de.rechnum.organization.Permission;
import de.rechnum.organization.RequiresPermission;
import de.rechnum.ratelimit.RateLimiter;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Tag(name = "analysis")
@RequestMapping("/api/organizations/current/documents/{documentId}/analysis")
class AnalysisController {

    private final AnalysisRuns runs;
    private final CurrentMember member;
    private final RateLimiter rateLimiter;

    AnalysisController(AnalysisRuns runs, CurrentMember member, RateLimiter rateLimiter) {
        this.runs = runs;
        this.member = member;
        this.rateLimiter = rateLimiter;
    }

    @PostMapping("/retry")
    @RequiresPermission(Permission.EDIT_DOCUMENTS)
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Start a document's failed analysis again")
    @ApiResponse(responseCode = "204", description = "The analysis is queued again")
    @ApiResponse(
            responseCode = "404",
            description = "No such document in this organization",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "The analysis has not failed, the document cannot be analysed or it is in the trash",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "429",
            description = "Too many retries; see Retry-After",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    void retryAnalysis(@PathVariable UUID documentId, @AuthenticationPrincipal Jwt accessToken) {
        var userId = AccessTokenClaims.userId(accessToken);
        var organizationId = member.organizationId();
        rateLimiter.consume(AnalysisRateLimits.RETRIES_PER_MEMBER, userId + ":" + organizationId);
        rateLimiter.consume(AnalysisRateLimits.RETRIES_PER_ORGANIZATION, organizationId.toString());
        runs.retry(userId, documentId);
    }
}
