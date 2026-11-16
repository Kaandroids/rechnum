package de.rechnum.document;

import de.rechnum.identity.AccessTokenClaims;
import de.rechnum.organization.Permission;
import de.rechnum.organization.RequiresPermission;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.io.IOException;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@RestController
@Tag(name = "documents")
@RequestMapping("/api/organizations/current/documents")
class DocumentController {

    private final DocumentIntake intake;

    DocumentController(DocumentIntake intake) {
        this.intake = intake;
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
}
