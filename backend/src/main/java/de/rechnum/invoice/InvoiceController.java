package de.rechnum.invoice;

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
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** The invoices the analysis made of the organization's documents. Read by everyone who may see the documents. */
@RestController
@Validated
@Tag(name = "invoices")
@RequestMapping("/api/organizations/current/invoices")
class InvoiceController {

    private final InvoiceListing listing;

    InvoiceController(InvoiceListing listing) {
        this.listing = listing;
    }

    /**
     * Newest first by the arrival of their documents; pass {@code nextArrivedAt} and {@code nextDocumentId} of a page
     * as {@code beforeArrivedAt} and {@code beforeDocumentId}.
     */
    @GetMapping
    @RequiresPermission(Permission.VIEW_DOCUMENTS)
    @Operation(summary = "List the invoices of a view")
    InvoiceListing.InvoicePage listInvoices(
            @RequestParam(defaultValue = "ALL") InvoiceView view,
            @RequestParam(required = false) @Nullable Instant beforeArrivedAt,
            @RequestParam(required = false) @Nullable UUID beforeDocumentId,
            @RequestParam(defaultValue = "50") @Min(1) @Max(100) int size) {
        return listing.page(view, null, cursor(beforeArrivedAt, beforeDocumentId), size);
    }

    /**
     * A view narrowed by a search for the sender or the number, paged like the list. A search term is often personal
     * data: it travels in the body, never in a URL that request logs keep (ADR 0036).
     */
    @PostMapping("/search")
    @RequiresPermission(Permission.VIEW_DOCUMENTS)
    @Operation(summary = "Search a view of the invoices by sender or number")
    InvoiceListing.InvoicePage searchInvoices(@RequestBody @Valid InvoiceSearch search) {
        return listing.page(
                search.view() == null ? InvoiceView.ALL : search.view(),
                search.query(),
                cursor(search.beforeArrivedAt(), search.beforeDocumentId()),
                search.size() == null ? 50 : search.size());
    }

    @GetMapping("/counts")
    @RequiresPermission(Permission.VIEW_DOCUMENTS)
    @Operation(summary = "Count the invoices of each view")
    InvoiceListing.InvoiceCounts countInvoices() {
        return listing.counts(null);
    }

    /** How many match in each view, so a search shows where else it found something (ADR 0036). */
    @PostMapping("/search/counts")
    @RequiresPermission(Permission.VIEW_DOCUMENTS)
    @Operation(summary = "Count the invoices of each view that match a search")
    InvoiceListing.InvoiceCounts countInvoiceSearch(@RequestBody @Valid InvoiceQuery query) {
        return listing.counts(query.query());
    }

    @GetMapping("/{invoiceId}")
    @RequiresPermission(Permission.VIEW_DOCUMENTS)
    @Operation(summary = "Read an invoice with every value the analysis read")
    @ApiResponse(responseCode = "200", description = "The invoice")
    @ApiResponse(
            responseCode = "404",
            description = "No such invoice in this organization, or its document is in the trash",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    InvoiceListing.InvoiceDetail getInvoice(@PathVariable UUID invoiceId) {
        return listing.one(invoiceId);
    }

    private static InvoiceListing.@Nullable Cursor cursor(@Nullable Instant arrivedAt, @Nullable UUID id) {
        if ((arrivedAt == null) != (id == null)) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "beforeArrivedAt and beforeDocumentId come together");
        }
        return arrivedAt == null ? null : new InvoiceListing.Cursor(arrivedAt, id);
    }

    /** @param query a part of the sender's name or of the number, in any case; empty: no search */
    record InvoiceQuery(
            @Schema(types = {"string", "null"}) @Nullable @Size(max = 200) @Pattern(regexp = "[^\\x00]*")
            String query) {}

    /**
     * A view, its search, and the page to read.
     *
     * @param view {@code ALL} when none is given
     * @param query a part of the sender's name or of the number, in any case; empty: no search
     * @param beforeArrivedAt with {@code beforeDocumentId}, the {@code nextArrivedAt} of the page before
     * @param size 50 when none is given
     */
    record InvoiceSearch(
            @Nullable InvoiceView view,

            @Schema(types = {"string", "null"}) @Nullable @Size(max = 200) @Pattern(regexp = "[^\\x00]*")
            String query,

            @Schema(
                    types = {"string", "null"},
                    format = "date-time")
            @Nullable
            Instant beforeArrivedAt,

            @Schema(
                    types = {"string", "null"},
                    format = "uuid")
            @Nullable
            UUID beforeDocumentId,

            @Schema(types = {"integer", "null"}) @Nullable @Min(1) @Max(100)
            Integer size) {}
}
