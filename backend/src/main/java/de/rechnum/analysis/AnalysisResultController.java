package de.rechnum.analysis;

import de.rechnum.organization.Permission;
import de.rechnum.organization.RequiresPermission;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Tag(name = "analysis")
@RequestMapping("/api/organizations/current/documents/analysis")
class AnalysisResultController {

    private final AnalysisResults results;

    AnalysisResultController(AnalysisResults results) {
        this.results = results;
    }

    /**
     * For the documents a page of the inbox shows, at most as many as a page holds. Ids are no personal data and may
     * stand in the URL (ADR 0036).
     */
    @GetMapping
    @RequiresPermission(Permission.VIEW_DOCUMENTS)
    @Operation(summary = "Read what the analysis made of documents")
    List<AnalysisResults.AnalysisResult> readAnalysisResults(
            @RequestParam("documentId") @Size(min = 1, max = 100) List<UUID> documentIds) {
        return results.of(documentIds);
    }
}
