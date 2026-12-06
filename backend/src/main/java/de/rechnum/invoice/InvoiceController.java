package de.rechnum.invoice;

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
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** The invoices the analysis made of the organization's documents. Read by everyone who may see the documents. */
@RestController
@Tag(name = "invoices")
@RequestMapping("/api/organizations/current/invoices")
class InvoiceController {

    private final InvoiceListing listing;
    private final InvoiceChanges changes;
    private final InvoiceChecks checks;
    private final InvoiceContinuations continuations;
    private final InvoiceEntries entries;
    private final AccountChoices accountChoices;
    private final RateLimiter rateLimiter;
    private final CurrentMember member;

    InvoiceController(
            InvoiceListing listing,
            InvoiceChanges changes,
            InvoiceChecks checks,
            InvoiceContinuations continuations,
            InvoiceEntries entries,
            AccountChoices accountChoices,
            RateLimiter rateLimiter,
            CurrentMember member) {
        this.listing = listing;
        this.changes = changes;
        this.checks = checks;
        this.continuations = continuations;
        this.entries = entries;
        this.accountChoices = accountChoices;
        this.rateLimiter = rateLimiter;
        this.member = member;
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
        return listing.page(view, null, InvoiceListing.Filters.NONE, cursor(beforeArrivedAt, beforeDocumentId), size);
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
                new InvoiceListing.Filters(search.taxCase(), search.payment(), search.currency()),
                cursor(search.beforeArrivedAt(), search.beforeDocumentId()),
                search.size() == null ? 50 : search.size());
    }

    @GetMapping("/counts")
    @RequiresPermission(Permission.VIEW_DOCUMENTS)
    @Operation(summary = "Count the invoices of each view")
    InvoiceListing.InvoiceCounts countInvoices() {
        return listing.counts(InvoiceView.ALL, null, InvoiceListing.Filters.NONE);
    }

    /**
     * How many match in each view, so a search shows where else it found something (ADR 0036); in the view given, how
     * many each filter's options would find and what is found comes to (#429).
     */
    @PostMapping("/search/counts")
    @RequiresPermission(Permission.VIEW_DOCUMENTS)
    @Operation(summary = "Count the invoices of each view that match a search")
    InvoiceListing.InvoiceCounts countInvoiceSearch(@RequestBody @Valid InvoiceQuery query) {
        return listing.counts(
                query.view() == null ? InvoiceView.ALL : query.view(),
                query.query(),
                new InvoiceListing.Filters(query.taxCase(), query.payment(), query.currency()));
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

    /**
     * Corrects values the analysis read (ADR 0045): each counts as certain, is checked by the rules a reading is, and
     * stays when the document is analysed again. Answers the invoice as it now is.
     */
    @PatchMapping("/{invoiceId}/values")
    @RequiresPermission(Permission.EDIT_DOCUMENTS)
    @Operation(summary = "Correct values of an invoice")
    @ApiResponse(responseCode = "200", description = "The invoice as it now is")
    @ApiResponse(
            responseCode = "400",
            description =
                    "A field a person cannot change, a choice or a VAT rate given as other than one, or a reason of"
                            + " their own without their words",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "404",
            description = "No such invoice in this organization, or its document is in the trash",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "The invoice is checked; take the check back first",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "429",
            description = "Too many changes; see Retry-After",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    InvoiceListing.InvoiceDetail changeInvoiceValues(
            @PathVariable UUID invoiceId,
            @RequestBody @Valid ValueChanges change,
            @AuthenticationPrincipal Jwt accessToken) {
        var words = ownWords(change.reason(), change.reasonText());
        var userId = AccessTokenClaims.userId(accessToken);
        rateLimiter.consume(InvoiceRateLimits.CHANGES_PER_MEMBER, userId + ":" + member.organizationId());
        changes.change(invoiceId, change.values(), change.reason(), words, userId);
        return listing.one(invoiceId);
    }

    // The person's own words come with the reason that asks for them, and only with it.
    private static @Nullable String ownWords(@Nullable ChangeReason reason, @Nullable String reasonText) {
        var words = reasonText == null || reasonText.isBlank() ? null : reasonText.strip();
        if ((reason == ChangeReason.OTHER) != (words != null)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "reasonText comes with the reason OTHER only");
        }
        return words;
    }

    /**
     * Chooses a position's account and booking key (ADR 0053): they stand, no later assignment overwrites them while
     * the position says the same. A key that does not fit the invoice's tax case is a doubt, not a refusal (ADR 0050).
     * Answers the invoice as it now is.
     */
    @PutMapping("/{invoiceId}/positions/{place}/account")
    @RequiresPermission(Permission.EDIT_DOCUMENTS)
    @Operation(summary = "Choose a position's account and booking key")
    @ApiResponse(responseCode = "200", description = "The invoice as it now is")
    @ApiResponse(
            responseCode = "400",
            description = "No account of four digits, or a booking key not of three",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "404",
            description = "No such invoice in this organization, its document is in the trash, or it has no such"
                    + " position",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "The invoice is checked; take the check back first",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "422",
            description = "The chart of accounts in use has no such account, or marks it as not used",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "429",
            description = "Too many changes; see Retry-After",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    InvoiceListing.InvoiceDetail choosePositionAccount(
            @PathVariable UUID invoiceId,
            @PathVariable int place,
            @RequestBody @Valid AccountChoice choice,
            @AuthenticationPrincipal Jwt accessToken) {
        // Checked before the limit, as for a change of values: a request that cannot be taken costs none.
        var words = ownWords(choice.reason(), choice.reasonText());
        var userId = AccessTokenClaims.userId(accessToken);
        rateLimiter.consume(InvoiceRateLimits.CHANGES_PER_MEMBER, userId + ":" + member.organizationId());
        accountChoices.choose(invoiceId, place, choice.account(), choice.bookingKey(), choice.reason(), words, userId);
        return listing.one(invoiceId);
    }

    /**
     * Checks the invoice (ADR 0046): it is read-only from now on, and its document can neither be put in the trash nor
     * deleted, until the check is taken back. Answers the invoice as it now is.
     */
    @PostMapping("/{invoiceId}/check")
    @RequiresPermission(Permission.EDIT_DOCUMENTS)
    @Operation(summary = "Check an invoice")
    @ApiResponse(responseCode = "200", description = "The invoice as it now is")
    @ApiResponse(
            responseCode = "404",
            description = "No such invoice in this organization, or its document is in the trash",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "The invoice is checked already",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "422",
            description =
                    "Something holds it: a doubt that stops it, neither corrected nor continued past, or a position's"
                            + " account that is doubtful, missing or still being chosen",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "429",
            description = "Too many changes; see Retry-After",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    InvoiceListing.InvoiceDetail checkInvoice(@PathVariable UUID invoiceId, @AuthenticationPrincipal Jwt accessToken) {
        var userId = AccessTokenClaims.userId(accessToken);
        rateLimiter.consume(InvoiceRateLimits.CHANGES_PER_MEMBER, userId + ":" + member.organizationId());
        checks.check(invoiceId, userId);
        return listing.one(invoiceId);
    }

    /**
     * Continues an invoice despite its reading's doubts (ADR 0061): the person confirms that every value with a doubt
     * stands so on the document. While its doubts are those confirmed, the invoice counts as having none and its
     * accounts are sought; the doubts stay on the values. Answers the invoice as it now is.
     */
    @PostMapping("/{invoiceId}/continue")
    @RequiresPermission(Permission.EDIT_DOCUMENTS)
    @Operation(summary = "Continue an invoice despite its doubts")
    @ApiResponse(responseCode = "200", description = "The invoice as it now is")
    @ApiResponse(
            responseCode = "400",
            description = "A note of more than 500 characters",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "404",
            description = "No such invoice in this organization, or its document is in the trash",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "The invoice is checked",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "422",
            description = "Its reading has no doubt that needs action",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "429",
            description = "Too many changes; see Retry-After",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    InvoiceListing.InvoiceDetail continueInvoice(
            @PathVariable UUID invoiceId,
            @RequestBody @Valid ContinuationNote continuation,
            @AuthenticationPrincipal Jwt accessToken) {
        var note = continuation.note() == null || continuation.note().isBlank()
                ? null
                : continuation.note().strip();
        var userId = AccessTokenClaims.userId(accessToken);
        rateLimiter.consume(InvoiceRateLimits.CHANGES_PER_MEMBER, userId + ":" + member.organizationId());
        continuations.proceed(invoiceId, note, userId);
        return listing.one(invoiceId);
    }

    /** Takes the check back (ADR 0046): the invoice can be changed again, and its document discarded. */
    @DeleteMapping("/{invoiceId}/check")
    @RequiresPermission(Permission.EDIT_DOCUMENTS)
    @Operation(summary = "Take back the check of an invoice")
    @ApiResponse(responseCode = "200", description = "The invoice as it now is")
    @ApiResponse(
            responseCode = "404",
            description = "No such invoice in this organization, or its document is in the trash",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "The invoice is not checked",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "429",
            description = "Too many changes; see Retry-After",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    InvoiceListing.InvoiceDetail withdrawInvoiceCheck(
            @PathVariable UUID invoiceId, @AuthenticationPrincipal Jwt accessToken) {
        var userId = AccessTokenClaims.userId(accessToken);
        rateLimiter.consume(InvoiceRateLimits.CHANGES_PER_MEMBER, userId + ":" + member.organizationId());
        checks.withdraw(invoiceId, userId);
        return listing.one(invoiceId);
    }

    /**
     * Enters the invoice of a document the analysis cannot read by hand (ADR 0049): a run failed, the document cannot
     * be analysed, or its file holds several documents. Judged by the analysis's rules; answers the invoice.
     */
    @PostMapping
    @RequiresPermission(Permission.EDIT_DOCUMENTS)
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Enter the invoice of a document by hand")
    @ApiResponse(responseCode = "201", description = "The invoice as it is now")
    @ApiResponse(
            responseCode = "400",
            description = "A field an invoice does not have, a VAT rate given as other than one, or no number, date or"
                    + " sender's name",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "404",
            description = "No such document in this organization",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "The document is in the trash or in doubt, the analysis may still read it, or it has an"
                    + " invoice",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "422",
            description = "The organization has this invoice already: the same sender, number and date",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "422",
            description = "The organization has this invoice already: the same sender, number and date",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "429",
            description = "Too many changes; see Retry-After",
            content = @Content(schema = @Schema(implementation = ProblemDetail.class)))
    InvoiceListing.InvoiceDetail enterInvoice(
            @RequestBody @Valid InvoiceEntry entry, @AuthenticationPrincipal Jwt accessToken) {
        var userId = AccessTokenClaims.userId(accessToken);
        rateLimiter.consume(InvoiceRateLimits.CHANGES_PER_MEMBER, userId + ":" + member.organizationId());
        return listing.one(entries.enter(entry.documentId(), entry.values(), userId));
    }

    /**
     * @param account the number of an account of the chart in use
     * @param bookingKey DATEV's three-digit tax key (Steuerschlüssel); null for none, as on an automatic account
     * @param reason why, as for a change of values; none, as a choice may go without one
     * @param reasonText the person's own words, for the reason {@code OTHER} only
     */
    record AccountChoice(
            @NotNull @Pattern(regexp = "[0-9]{4}") String account,

            @Schema(types = {"string", "null"}) @Nullable @Pattern(regexp = "[0-9]{3}")
            String bookingKey,

            @Schema(types = {"string", "null"}) @Nullable ChangeReason reason,

            @Schema(types = {"string", "null"}) @Nullable @Size(max = 200) @Pattern(regexp = "[^\\x00]*")
            String reasonText) {}

    /**
     * An invoice a person enters.
     *
     * @param documentId the document it is the invoice of
     * @param values each field's text, by field such as {@code identity.invoiceNumber}, as it is printed; empty or null
     *     where the value is not on the document
     */
    record InvoiceEntry(
            @NotNull UUID documentId,

            @NotNull @Size(min = 1, max = 40)
            Map<@Size(max = 100) String, @Nullable @Size(max = 500) @Pattern(regexp = "[^\\x00]*") String> values) {}

    /** @param note the person's own words, optional; blank is none */
    record ContinuationNote(
            @Schema(types = {"string", "null"}) @Nullable @Size(max = 500) @Pattern(regexp = "[^\\x00]*")
            String note) {}

    /**
     * Values a person changes, with why.
     *
     * @param values each field's new text, by field such as {@code identity.invoiceNumber}, as it is printed or should
     *     be; empty or null where the value is not on the document
     * @param reason why; none, as a change may go without one unless the organization asks for it (#386)
     * @param reasonText the person's own words, for the reason {@code OTHER} only
     */
    record ValueChanges(
            @NotNull @Size(min = 1, max = 40)
            Map<@Size(max = 100) String, @Nullable @Size(max = 500) @Pattern(regexp = "[^\\x00]*") String> values,

            @Schema(types = {"string", "null"}) @Nullable ChangeReason reason,

            @Schema(types = {"string", "null"}) @Nullable @Size(max = 200) @Pattern(regexp = "[^\\x00]*")
            String reasonText) {}

    private static InvoiceListing.@Nullable Cursor cursor(@Nullable Instant arrivedAt, @Nullable UUID id) {
        if ((arrivedAt == null) != (id == null)) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "beforeArrivedAt and beforeDocumentId come together");
        }
        return arrivedAt == null ? null : new InvoiceListing.Cursor(arrivedAt, id);
    }

    /**
     * @param query a part of the sender's name or of the number, in any case; empty: no search
     * @param view the view whose filter options are counted and whose invoices are summed; {@code ALL} when none
     * @param taxCase only invoices of this tax case, such as {@code REVERSE_CHARGE}
     * @param payment only invoices whose payment stands so; {@code OPEN}: all not paid
     * @param currency only invoices in euro, or in another currency
     */
    record InvoiceQuery(
            @Schema(types = {"string", "null"}) @Nullable @Size(max = 200) @Pattern(regexp = "[^\\x00]*")
            String query,

            // Not required: a client of the counts before #429 sends none, and gets those of all invoices.
            @Schema(types = {"string", "null"}) @Nullable InvoiceView view,

            @Schema(types = {"string", "null"}) @Nullable @Pattern(regexp = "[A-Z_]{1,40}")
            String taxCase,

            @Schema(types = {"string", "null"}) InvoiceListing.@Nullable Payment payment,
            @Schema(types = {"string", "null"}) InvoiceListing.@Nullable CurrencyFilter currency) {}

    /**
     * A view, its search, and the page to read.
     *
     * @param view {@code ALL} when none is given
     * @param query a part of the sender's name or of the number, in any case; empty: no search
     * @param beforeArrivedAt with {@code beforeDocumentId}, the {@code nextArrivedAt} of the page before
     * @param size 50 when none is given
     * @param taxCase only invoices of this tax case, such as {@code REVERSE_CHARGE}
     * @param payment only invoices whose payment stands so; {@code OPEN}: all not paid
     * @param currency only invoices in euro, or in another currency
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
            Integer size,

            @Schema(types = {"string", "null"}) @Nullable @Pattern(regexp = "[A-Z_]{1,40}")
            String taxCase,

            @Schema(types = {"string", "null"}) InvoiceListing.@Nullable Payment payment,
            @Schema(types = {"string", "null"}) InvoiceListing.@Nullable CurrencyFilter currency) {}
}
