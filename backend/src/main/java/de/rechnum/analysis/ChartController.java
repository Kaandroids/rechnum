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
import jakarta.validation.constraints.NotNull;
import java.util.List;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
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
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * The charts an organization can use (#456, ADR 0055): rechnum's standards and its own copies. Every member reads them,
 * owners and admins copy, rename and delete copies.
 */
@RestController
@Tag(name = "charts")
@RequestMapping("/api/organizations/current/charts")
class ChartController {

    // Counted in characters by the service, as PostgreSQL counts them: a size of the API would count UTF-16 units.
    private static final String NAME = "1 to 80 characters, its spaces written as one; once among the copies";

    private final ChartCopies copies;
    private final ChartCopyAccounts accounts;

    ChartController(ChartCopies copies, ChartCopyAccounts accounts) {
        this.copies = copies;
        this.accounts = accounts;
    }

    @GetMapping
    @RequiresPermission(Permission.VIEW_ORGANIZATION)
    @Operation(summary = "List rechnum's standard charts and the organization's copies")
    ChartCopies.Charts listCharts() {
        return copies.list();
    }

    @GetMapping("/standards/{chart}/accounts")
    @RequiresPermission(Permission.VIEW_ORGANIZATION)
    @Operation(summary = "Read a standard chart's accounts")
    @ApiResponse(responseCode = "200", description = "The accounts by number")
    @ApiResponse(
            responseCode = "404",
            description = "No standard of this chart yet",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    List<ChartCopies.ChartAccount> readStandardAccounts(@PathVariable ChartSettings.Chart chart) {
        return copies.standardAccounts(chart);
    }

    @GetMapping("/copies/{copyId}/accounts")
    @RequiresPermission(Permission.VIEW_ORGANIZATION)
    @Operation(summary = "Read a copy's accounts: the standard's as the copy changed them, and its own")
    @ApiResponse(responseCode = "200", description = "The accounts by number")
    @ApiResponse(
            responseCode = "404",
            description = "No such copy",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    List<ChartCopies.ChartAccount> readCopyAccounts(@PathVariable UUID copyId) {
        return copies.copyAccounts(copyId);
    }

    @PostMapping("/copies")
    @ResponseStatus(HttpStatus.CREATED)
    @RequiresPermission(Permission.UPDATE_ORGANIZATION)
    @Operation(summary = "Copy a standard, or one of the organization's copies, into a copy with a name of its own")
    @ApiResponse(responseCode = "201", description = "The copy")
    @ApiResponse(
            responseCode = "400",
            description = "Neither or both to copy from, a standard not offered yet, or a name blank or too long",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "404",
            description = "No such copy to copy from",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "Another copy has this name",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    ChartCopies.CopySummary copyChart(@RequestBody @Valid NewCopy copy, @AuthenticationPrincipal Jwt accessToken) {
        return copies.copy(copy.fromStandard(), copy.fromCopy(), copy.name(), AccessTokenClaims.userId(accessToken));
    }

    @PutMapping("/copies/{copyId}")
    @RequiresPermission(Permission.UPDATE_ORGANIZATION)
    @Operation(summary = "Rename a copy")
    @ApiResponse(responseCode = "200", description = "The copy")
    @ApiResponse(
            responseCode = "400",
            description = "A name blank or too long",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "404",
            description = "No such copy",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "Another copy has this name",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    ChartCopies.CopySummary renameCopy(
            @PathVariable UUID copyId, @RequestBody @Valid CopyName name, @AuthenticationPrincipal Jwt accessToken) {
        return copies.rename(copyId, name.name(), AccessTokenClaims.userId(accessToken));
    }

    @DeleteMapping("/copies/{copyId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @RequiresPermission(Permission.UPDATE_ORGANIZATION)
    @Operation(summary = "Delete a copy; invoices assigned from it keep their accounts")
    @ApiResponse(responseCode = "204", description = "Deleted")
    @ApiResponse(
            responseCode = "404",
            description = "No such copy",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "The copy in use",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    void deleteCopy(@PathVariable UUID copyId, @AuthenticationPrincipal Jwt accessToken) {
        copies.delete(copyId, AccessTokenClaims.userId(accessToken));
    }

    @PutMapping("/copies/{copyId}/accounts/{number}")
    @RequiresPermission(Permission.UPDATE_ORGANIZATION)
    @Operation(summary = "Change an account of a copy; a standard one keeps only what differs from the standard")
    @ApiResponse(responseCode = "200", description = "The account as the copy reads it")
    @ApiResponse(
            responseCode = "400",
            description = "A name or description blank or too long, a category not of the chart, or examples too many",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "404",
            description = "No such copy or account",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    ChartCopies.ChartAccount changeAccount(
            @PathVariable UUID copyId,
            @PathVariable String number,
            @RequestBody @Valid AccountTexts texts,
            @AuthenticationPrincipal Jwt accessToken) {
        return accounts.change(copyId, number, texts.texts(), AccessTokenClaims.userId(accessToken));
    }

    @PostMapping("/copies/{copyId}/accounts")
    @ResponseStatus(HttpStatus.CREATED)
    @RequiresPermission(Permission.UPDATE_ORGANIZATION)
    @Operation(summary = "Add an account of the copy's own, with a free four-digit number")
    @ApiResponse(responseCode = "201", description = "The account")
    @ApiResponse(
            responseCode = "400",
            description = "No four-digit number, or texts the analysis could not read",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "404",
            description = "No such copy",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "A number the copy has already",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    ChartCopies.ChartAccount addAccount(
            @PathVariable UUID copyId,
            @RequestBody @Valid NewAccount account,
            @AuthenticationPrincipal Jwt accessToken) {
        return accounts.add(copyId, account.number(), account.texts(), AccessTokenClaims.userId(accessToken));
    }

    @PutMapping("/copies/{copyId}/accounts/{number}/unused")
    @RequiresPermission(Permission.UPDATE_ORGANIZATION)
    @Operation(summary = "Mark an account of a copy as used or not; one not used is never proposed")
    @ApiResponse(responseCode = "200", description = "The account")
    @ApiResponse(
            responseCode = "404",
            description = "No such copy or account",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    ChartCopies.ChartAccount useAccount(
            @PathVariable UUID copyId,
            @PathVariable String number,
            @RequestBody @Valid Unused unused,
            @AuthenticationPrincipal Jwt accessToken) {
        return accounts.use(copyId, number, unused.unused(), AccessTokenClaims.userId(accessToken));
    }

    @DeleteMapping("/copies/{copyId}/accounts/{number}/changes")
    @RequiresPermission(Permission.UPDATE_ORGANIZATION)
    @Operation(summary = "Set a changed standard account of a copy back to the standard")
    @ApiResponse(responseCode = "200", description = "The account")
    @ApiResponse(
            responseCode = "404",
            description = "No such copy or standard account",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    ChartCopies.ChartAccount resetAccount(
            @PathVariable UUID copyId, @PathVariable String number, @AuthenticationPrincipal Jwt accessToken) {
        return accounts.reset(copyId, number, AccessTokenClaims.userId(accessToken));
    }

    @DeleteMapping("/copies/{copyId}/accounts/{number}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @RequiresPermission(Permission.UPDATE_ORGANIZATION)
    @Operation(summary = "Remove an account of the copy's own; invoices that use it keep it")
    @ApiResponse(responseCode = "204", description = "Removed")
    @ApiResponse(
            responseCode = "400",
            description = "A standard account, which is marked as not used instead",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "404",
            description = "No such copy or account",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    void removeAccount(
            @PathVariable UUID copyId, @PathVariable String number, @AuthenticationPrincipal Jwt accessToken) {
        accounts.remove(copyId, number, AccessTokenClaims.userId(accessToken));
    }

    /** What a person gives of an account; the service checks it, as the analysis needs it. */
    record AccountTexts(
            @NotNull String name,
            @NotNull String category,
            @NotNull String description,
            @NotNull List<String> fitsFor,
            @NotNull List<String> notFor) {

        ChartCopyAccounts.Texts texts() {
            return new ChartCopyAccounts.Texts(name, category, description, fitsFor, notFor);
        }
    }

    /** An account of the copy's own: its number and texts. */
    record NewAccount(
            @NotNull String number,
            @NotNull String name,
            @NotNull String category,
            @NotNull String description,
            @NotNull List<String> fitsFor,
            @NotNull List<String> notFor) {

        ChartCopyAccounts.Texts texts() {
            return new ChartCopyAccounts.Texts(name, category, description, fitsFor, notFor);
        }
    }

    record Unused(boolean unused) {}

    /**
     * @param fromStandard a standard to copy
     * @param fromCopy one of the organization's copies to copy, in place of a standard
     */
    record NewCopy(
            @Schema(types = {"string", "null"}) ChartSettings.@Nullable Chart fromStandard,

            @Schema(
                    types = {"string", "null"},
                    format = "uuid")
            @Nullable
            UUID fromCopy,

            @NotNull @Schema(description = NAME) String name) {}

    record CopyName(@NotNull @Schema(description = NAME) String name) {}
}
