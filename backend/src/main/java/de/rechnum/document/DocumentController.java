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
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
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
import org.springframework.web.bind.annotation.RequestBody;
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
    @Operation(summary = "Upload a document: a PDF, or an e-invoice as an XML file")
    @ApiResponse(
            responseCode = "201",
            description = "Taken in; marked as a possible duplicate if the same file is there")
    @ApiResponse(
            responseCode = "413",
            description = "Larger than 20 MB",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "415",
            description = "Neither a PDF nor an e-invoice as XML; the property reason says UNSUPPORTED_TYPE, or"
                    + " NOT_AN_INVOICE for XML that is no e-invoice in UBL or CII",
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
            description =
                    "Already in the trash, its invoice is checked (ADR 0046), or changed by someone else meanwhile",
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
    @ApiResponse(
            responseCode = "429",
            description = "Restoring would start the document's cancelled analysis again, and too many were started"
                    + " again; see Retry-After. The document stays in the trash",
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
            description = "Not in the trash, or its invoice is checked (ADR 0046)",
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
            @RequestParam(defaultValue = "50") @Min(1) @Max(100) int size) {
        if ((beforeUploadedAt == null) != (beforeId == null)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "beforeUploadedAt and beforeId come together");
        }
        var before = beforeUploadedAt == null ? null : new DocumentListing.Cursor(beforeUploadedAt, beforeId);
        return listing.page(view, DocumentListing.Filter.NONE, before, size);
    }

    /**
     * A view narrowed by a search and filters, newest first and paged like the list. A search term is often personal
     * data: it travels in the body, never in a URL that request logs keep (ADR 0036).
     */
    @PostMapping("/search")
    @RequiresPermission(Permission.VIEW_DOCUMENTS)
    @Operation(summary = "Search a view of the inbox")
    DocumentListing.DocumentPage searchDocuments(@RequestBody @Valid DocumentSearch search) {
        if ((search.beforeUploadedAt() == null) != (search.beforeId() == null)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "beforeUploadedAt and beforeId come together");
        }
        var before = search.beforeUploadedAt() == null
                ? null
                : new DocumentListing.Cursor(search.beforeUploadedAt(), search.beforeId());
        return listing.page(
                search.view() == null ? DocumentView.INBOX : search.view(),
                search.filter().toFilter(),
                before,
                search.size() == null ? 50 : search.size());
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
    @Operation(summary = "Count the documents of each view of the inbox")
    DocumentListing.DocumentCounts countDocuments() {
        return listing.counts(DocumentListing.Filter.NONE);
    }

    /** How many match in each view, so a search shows where else it found something (ADR 0036). */
    @PostMapping("/search/counts")
    @RequiresPermission(Permission.VIEW_DOCUMENTS)
    @Operation(summary = "Count the documents of each view of the inbox that match a search")
    DocumentListing.DocumentCounts countSearch(@RequestBody @Valid DocumentFilter filter) {
        return listing.counts(filter.toFilter());
    }

    @GetMapping("/uploaders")
    @RequiresPermission(Permission.VIEW_DOCUMENTS)
    @Operation(summary = "List who uploaded documents to the organization, to filter the inbox by")
    List<DocumentListing.DocumentUploader> listUploaders() {
        return listing.uploaders();
    }

    /**
     * The original file, as it was uploaded, streamed by the backend (ADR 0030). Always as a download of its kind, a
     * PDF or XML, so a browser never shows it as a page of rechnum or runs what a crafted file carries (ADR 0031, ADR
     * 0069); Spring Security adds {@code X-Content-Type-Options: nosniff} to every answer, so no browser guesses
     * another type either. Sent on the request's own thread: a slow download is not cut off by a timeout of
     * asynchronous requests, nor waits for or holds up a thread other work shares.
     */
    @GetMapping("/{documentId}/file")
    @RequiresPermission(Permission.VIEW_DOCUMENTS)
    @Operation(summary = "Download the original file of a document")
    @ApiResponse(
            responseCode = "200",
            content = {
                @Content(mediaType = "application/pdf", schema = @Schema(type = "string", format = "binary")),
                @Content(mediaType = "application/xml", schema = @Schema(type = "string", format = "binary"))
            })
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
            response.setContentType(document.getKind().mediaType());
            response.setContentLengthLong(document.getSizeBytes());
            response.setHeader(
                    HttpHeaders.CONTENT_DISPOSITION,
                    ContentDisposition.attachment()
                            .filename(downloadName(document.getFileName(), document.getKind()), StandardCharsets.UTF_8)
                            .build()
                            .toString());
            content.transferTo(response.getOutputStream());
        }
    }

    // The file is saved as what it is, whatever its name says: "Rechnung.bat" would otherwise run.
    static String downloadName(String fileName, DocumentKind kind) {
        return fileName.toLowerCase(Locale.ROOT).endsWith(kind.extension()) ? fileName : fileName + kind.extension();
    }

    /**
     * A search and filters of the inbox (#317).
     *
     * @param query a part of the file name, in any case, as typed
     * @param uploadedBy who uploaded the documents
     * @param uploadedSince uploaded at or after
     */
    record DocumentFilter(
            // Text the database cannot store is refused as a bad request, not failed as a server error.
            @Schema(types = {"string", "null"}) @Nullable @Size(max = 200) @Pattern(regexp = "[^\\x00]*")
            String query,

            @Schema(
                    types = {"string", "null"},
                    format = "uuid")
            @Nullable
            UUID uploadedBy,

            @Schema(
                    types = {"string", "null"},
                    format = "date-time")
            @Nullable
            Instant uploadedSince) {

        DocumentListing.Filter toFilter() {
            return new DocumentListing.Filter(query, uploadedBy, uploadedSince);
        }
    }

    /**
     * A view, its search and filters, and the page to read.
     *
     * @param view {@code INBOX} when none is given
     * @param beforeUploadedAt with {@code beforeId}, the {@code nextUploadedAt} of the page before
     * @param size 50 when none is given
     */
    record DocumentSearch(
            @Nullable DocumentView view,
            @NotNull @Valid DocumentFilter filter,

            @Schema(
                    types = {"string", "null"},
                    format = "date-time")
            @Nullable
            Instant beforeUploadedAt,

            @Schema(
                    types = {"string", "null"},
                    format = "uuid")
            @Nullable
            UUID beforeId,

            @Schema(types = {"integer", "null"}) @Nullable @Min(1) @Max(100)
            Integer size) {}
}
