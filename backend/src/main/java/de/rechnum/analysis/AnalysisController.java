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
            description =
                    "The analysis has not failed, or the document cannot be analysed, is in the trash or is in doubt"
                            + " as a copy",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "429",
            description = "Too many retries; see Retry-After",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    void retryAnalysis(@PathVariable UUID documentId, @AuthenticationPrincipal Jwt accessToken) {
        var userId = AccessTokenClaims.userId(accessToken);
        rateLimiter.consume(AnalysisRateLimits.RETRIES_PER_MEMBER, userId + ":" + member.organizationId());
        runs.retry(userId, documentId);
    }

    /**
     * Assigns the accounts of a document's invoice again (#538): after a setting the assignment depends on changed, as
     * a person asks. The accounts a person chose stay.
     */
    @PostMapping("/assign-accounts")
    @RequiresPermission(Permission.EDIT_DOCUMENTS)
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Assign the accounts of a document's invoice again")
    @ApiResponse(responseCode = "204", description = "The assignment is queued; the accounts a person chose stay")
    @ApiResponse(
            responseCode = "404",
            description = "No such document in this organization",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "The document is in the trash or has no invoice, or the invoice is checked or its reading has"
                    + " a doubt no one settled",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "429",
            description = "Too many analyses started again; see Retry-After",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    void assignAccounts(@PathVariable UUID documentId, @AuthenticationPrincipal Jwt accessToken) {
        var userId = AccessTokenClaims.userId(accessToken);
        // Each starts a run again, as a retry does: counted with them.
        rateLimiter.consume(AnalysisRateLimits.RETRIES_PER_MEMBER, userId + ":" + member.organizationId());
        runs.assignAgain(userId, documentId);
    }

    /**
     * Takes a document the analysis stopped as an invoice all the same (ADR 0048): one it took for no invoice, or for
     * an invoice the organization has already. The analysis goes on, and every later run keeps the decision.
     */
    @PostMapping("/take-as-invoice")
    @RequiresPermission(Permission.EDIT_DOCUMENTS)
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Take a document the analysis stopped as an invoice")
    @ApiResponse(responseCode = "204", description = "Taken; the analysis goes on")
    @ApiResponse(
            responseCode = "404",
            description = "No such document in this organization",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "The analysis did not stop it as no invoice or as a repeat, as after it was taken already, or"
                    + " it is in the trash or in doubt as a copy",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "429",
            description = "Too many analyses started again; see Retry-After",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    void takeAsInvoice(@PathVariable UUID documentId, @AuthenticationPrincipal Jwt accessToken) {
        var userId = AccessTokenClaims.userId(accessToken);
        // Each starts the analysis again, as a retry does: counted with them.
        rateLimiter.consume(AnalysisRateLimits.RETRIES_PER_MEMBER, userId + ":" + member.organizationId());
        runs.takeAsInvoice(userId, documentId);
    }
}
