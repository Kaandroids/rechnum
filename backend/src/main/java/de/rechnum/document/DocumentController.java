package de.rechnum.document;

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
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

@RestController
@Tag(name = "documents")
@RequestMapping("/api/organizations/current/documents")
class DocumentController {

    private final DocumentIntake intake;
    // Text the database cannot store; refused as a bad request, not failed as a server error.
    private static final String NO_NUL = "[^\\x00]*";

    private final DocumentListing listing;
    private final DocumentDecisions decisions;
    private final DocumentRepository documents;
    private final DocumentFiles files;
    private final CurrentMember member;
    private final RateLimiter rateLimiter;

    DocumentController(
            DocumentIntake intake,
            DocumentListing listing,
            DocumentDecisions decisions,
            DocumentRepository documents,
            DocumentFiles files,
            CurrentMember member,
            RateLimiter rateLimiter) {
        this.intake = intake;
        this.listing = listing;
        this.decisions = decisions;
        this.documents = documents;
        this.files = files;
        this.member = member;
        this.rateLimiter = rateLimiter;
    }

    // One file per request, so a file refused does not fail the others (ADR 0031).
    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @RequiresPermission(Permission.EDIT_DOCUMENTS)
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Upload a PDF document")
    @ApiResponse(
            responseCode = "201",
            description = "Taken in; marked as a possible duplicate if the same file is there")
    @ApiResponse(
            responseCode = "413",
            description = "Larger than 20 MB",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "415",
            description = "Not a PDF",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "429",
            description = "Too many uploads or too much volume; see Retry-After",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    DocumentResponse uploadDocument(@RequestPart("file") MultipartFile file, @AuthenticationPrincipal Jwt accessToken)
            throws IOException {
        return intake.upload(AccessTokenClaims.userId(accessToken), file);
    }

    @PostMapping("/{documentId}/discard")
    @RequiresPermission(Permission.EDIT_DOCUMENTS)
    @Operation(summary = "Put a document in the trash")
    @ApiResponse(responseCode = "200", description = "The document as it is now")
    @ApiResponse(
            responseCode = "404",
            description = "No such document in this organization",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "Already in the trash, or changed by someone else meanwhile",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    DocumentResponse discardDocument(@PathVariable UUID documentId, @AuthenticationPrincipal Jwt accessToken) {
        return decisions.discard(AccessTokenClaims.userId(accessToken), documentId);
    }

    @PostMapping("/{documentId}/restore")
    @RequiresPermission(Permission.EDIT_DOCUMENTS)
    @Operation(summary = "Restore a document from the trash")
    @ApiResponse(responseCode = "200", description = "The document as it is now")
    @ApiResponse(
            responseCode = "404",
            description = "No such document in this organization",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "Not in the trash, or changed by someone else meanwhile",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    DocumentResponse restoreDocument(@PathVariable UUID documentId, @AuthenticationPrincipal Jwt accessToken) {
        return decisions.restore(AccessTokenClaims.userId(accessToken), documentId);
    }

    @DeleteMapping("/{documentId}")
    @RequiresPermission(Permission.DELETE_DOCUMENTS)
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Delete a document in the trash for good")
    @ApiResponse(responseCode = "204", description = "Deleted; the audit log keeps that it existed")
    @ApiResponse(
            responseCode = "404",
            description = "No such document in this organization",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "Not in the trash",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    void deleteDocument(@PathVariable UUID documentId, @AuthenticationPrincipal Jwt accessToken) {
        decisions.delete(AccessTokenClaims.userId(accessToken), documentId);
    }

    @PostMapping("/{documentId}/keep")
    @RequiresPermission(Permission.EDIT_DOCUMENTS)
    @Operation(summary = "Keep a possible duplicate as a document of its own")
    @ApiResponse(responseCode = "200", description = "The document as it is now")
    @ApiResponse(
            responseCode = "404",
            description = "No such document in this organization",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "Nothing in doubt, or changed by someone else meanwhile",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    DocumentResponse keepDocument(@PathVariable UUID documentId, @AuthenticationPrincipal Jwt accessToken) {
        return decisions.keep(AccessTokenClaims.userId(accessToken), documentId);
    }

    /**
     * Newest first; pass {@code nextUploadedAt} and {@code nextId} of a page as {@code beforeUploadedAt} and
     * {@code beforeId}.
     */
    @GetMapping
    @RequiresPermission(Permission.VIEW_DOCUMENTS)
    @Operation(summary = "List the documents of a view of the inbox")
    DocumentListing.DocumentPage listDocuments(
            @RequestParam(defaultValue = "INBOX") DocumentView view,
            @RequestParam(required = false) @Nullable Instant beforeUploadedAt,
            @RequestParam(required = false) @Nullable UUID beforeId,
            @RequestParam(defaultValue = "50") @Min(1) @Max(100) int size,
            @RequestParam(required = false)
                    @Nullable
                    @Size(max = 200)
                    @Pattern(regexp = NO_NUL, message = "q holds a NUL")
                    String q,
            @RequestParam(required = false) @Nullable UUID uploadedBy,
            @RequestParam(required = false) @Nullable Instant uploadedSince) {
        if ((beforeUploadedAt == null) != (beforeId == null)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "beforeUploadedAt and beforeId come together");
        }
        var before = beforeUploadedAt == null ? null : new DocumentListing.Cursor(beforeUploadedAt, beforeId);
        return listing.page(view, new DocumentListing.Filter(q, uploadedBy, uploadedSince), before, size);
    }

    @GetMapping("/{documentId}")
    @RequiresPermission(Permission.VIEW_DOCUMENTS)
    @Operation(summary = "Read one document, in whichever view it is")
    @ApiResponse(responseCode = "200", description = "The document")
    @ApiResponse(
            responseCode = "404",
            description = "No such document in this organization",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    DocumentListing.DocumentSummary getDocument(@PathVariable UUID documentId) {
        return listing.one(documentId);
    }

    @GetMapping("/counts")
    @RequiresPermission(Permission.VIEW_DOCUMENTS)
    @Operation(summary = "Count the documents of each view of the inbox, those matching the filter if one is given")
    DocumentListing.DocumentCounts countDocuments(
            @RequestParam(required = false)
                    @Nullable
                    @Size(max = 200)
                    @Pattern(regexp = NO_NUL, message = "q holds a NUL")
                    String q,
            @RequestParam(required = false) @Nullable UUID uploadedBy,
            @RequestParam(required = false) @Nullable Instant uploadedSince) {
        return listing.counts(new DocumentListing.Filter(q, uploadedBy, uploadedSince));
    }

    @GetMapping("/uploaders")
    @RequiresPermission(Permission.VIEW_DOCUMENTS)
    @Operation(summary = "List who uploaded documents to the organization, to filter the inbox by")
    List<DocumentListing.DocumentUploader> listUploaders() {
        return listing.uploaders();
    }

    /**
     * The original file, as it was uploaded, streamed by the backend (ADR 0030). Always as a download of a PDF, so a
     * browser never shows it as a page of rechnum, whatever is in it (ADR 0031); Spring Security adds
     * {@code X-Content-Type-Options: nosniff} to every answer, so no browser guesses another type either. Sent on the
     * request's own thread: a slow download is not cut off by a timeout of asynchronous requests, nor waits for or
     * holds up a thread other work shares.
     */
    @GetMapping("/{documentId}/file")
    @RequiresPermission(Permission.VIEW_DOCUMENTS)
    @Operation(summary = "Download the original file of a document")
    @ApiResponse(
            responseCode = "200",
            content = @Content(mediaType = "application/pdf", schema = @Schema(type = "string", format = "binary")))
    @ApiResponse(
            responseCode = "404",
            description = "No such document in this organization",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    void downloadDocument(
            @PathVariable UUID documentId, @AuthenticationPrincipal Jwt accessToken, HttpServletResponse response)
            throws IOException {
        var document = documents.findById(documentId).orElseThrow(DocumentNotFoundException::new);
        var organizationId = member.organizationId();
        rateLimiter.consume(
                DocumentRateLimits.DOWNLOADS_PER_MEMBER, AccessTokenClaims.userId(accessToken) + ":" + organizationId);
        rateLimiter.consume(DocumentRateLimits.DOWNLOADS_PER_ORGANIZATION, organizationId.toString());
        try (var content = files.open(organizationId, documentId)) {
            response.setContentType(MediaType.APPLICATION_PDF_VALUE);
            response.setContentLengthLong(document.getSizeBytes());
            response.setHeader(
                    HttpHeaders.CONTENT_DISPOSITION,
                    ContentDisposition.attachment()
                            .filename(downloadName(document.getFileName()), StandardCharsets.UTF_8)
                            .build()
                            .toString());
            content.transferTo(response.getOutputStream());
        }
    }

    // The file is a PDF, so it is saved as one, whatever its name says: "Rechnung.bat" would otherwise run.
    static String downloadName(String fileName) {
        return fileName.toLowerCase(Locale.ROOT).endsWith(".pdf") ? fileName : fileName + ".pdf";
    }
}
