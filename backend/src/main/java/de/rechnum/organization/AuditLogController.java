package de.rechnum.organization;

import de.rechnum.audit.AuditEntries;
import de.rechnum.audit.AuditEntries.Entry;
import de.rechnum.audit.AuditEntries.Filter;
import de.rechnum.identity.AccessTokenClaims;
import de.rechnum.identity.Accounts;
import de.rechnum.identity.Accounts.Profile;
import de.rechnum.ratelimit.RateLimiter;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Pattern;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

// The organization's audit log (ADR 0024). Here rather than in the audit module, which must not depend on the
// permissions of this one: this module already publishes the audit events.
@Tag(name = "audit-log")
@RestController
@RequestMapping("/api/organizations/current")
class AuditLogController {

    // The target types of the entries the module owning invoices and documents names (ADR 0059).
    private static final String INVOICE = "invoice";
    private static final String DOCUMENT = "document";

    // The organizations are German: the day of the file name is theirs.
    private static final ZoneId BERLIN = ZoneId.of("Europe/Berlin");

    // One area or several, comma-separated, such as a page's tab that shows the settings (organization, analysis,
    // audit_log) together; ten at most, more than the log has.
    private static final String AREAS = "[a-z_]{1,40}(,[a-z_]{1,40}){0,9}";

    private final AuditEntries entries;
    private final Accounts accounts;
    private final CurrentOrganization currentOrganization;
    private final AuditSubjects subjects;
    private final RateLimiter rateLimiter;
    private final Clock clock;

    AuditLogController(
            AuditEntries entries,
            Accounts accounts,
            CurrentOrganization currentOrganization,
            AuditSubjects subjects,
            RateLimiter rateLimiter,
            Clock clock) {
        this.entries = entries;
        this.accounts = accounts;
        this.currentOrganization = currentOrganization;
        this.subjects = subjects;
        this.rateLimiter = rateLimiter;
        this.clock = clock;
    }

    /**
     * Newest first; pass {@code next} of a page as {@code before} for the one after it. The area is the part of the
     * action before the dot, such as {@code member}; several are given comma-separated, and an entry in any of them is
     * read.
     */
    @GetMapping("/audit-log")
    @RequiresPermission(Permission.VIEW_AUDIT_LOG)
    AuditLogPage listAuditLog(
            @RequestParam(required = false) @Nullable @Pattern(regexp = AREAS) String area,
            @RequestParam(required = false) @Nullable UUID actor,
            @RequestParam(required = false) @Nullable Instant from,
            @RequestParam(required = false) @Nullable Instant until,
            @RequestParam(required = false) @Nullable @Min(1) Long before,
            @RequestParam(defaultValue = "50") @Min(1) @Max(100) int size) {
        // A deleted account is not to be followed through the log, not even by its id (ADR 0024).
        if (actor != null && accounts.profilesOf(List.of(actor)).isEmpty()) {
            return new AuditLogPage(List.of(), null);
        }
        // One more than asked tells whether another page follows.
        var organization = currentOrganization.get();
        var found = entries.page(organization.id(), new Filter(areas(area), actor, from, until), before, size + 1);
        var page = found.subList(0, Math.min(size, found.size()));
        var people = new HashSet<UUID>();
        var invoices = new HashSet<UUID>();
        var documents = new HashSet<UUID>();
        page.forEach(entry -> {
            if (entry.actorId() != null) {
                people.add(entry.actorId());
            }
            if (isMember(entry)) {
                people.add(entry.targetId());
            }
            if (isAbout(entry, INVOICE)) {
                invoices.add(entry.targetId());
            }
            if (isAbout(entry, DOCUMENT)) {
                documents.add(entry.targetId());
            }
        });
        // Asked once per page: an account missing here was deleted (ADR 0017).
        var existing = accounts.profilesOf(people);
        // What an invoice or a document entry is about, named as it is now and never stored in the log (ADR 0059);
        // gone with a document deleted for good. Only for readers who may see invoices and documents themselves: the
        // log as a whole does not open them (ADR 0024).
        var mayViewDocuments = organization.permissions().contains(Permission.VIEW_DOCUMENTS);
        var aboutInvoices = mayViewDocuments
                ? subjects.ofInvoices(organization.id(), invoices)
                : Map.<UUID, AuditSubjects.Subject>of();
        var aboutDocuments = mayViewDocuments
                ? subjects.ofDocuments(organization.id(), documents)
                : Map.<UUID, AuditSubjects.Subject>of();
        return new AuditLogPage(
                page.stream()
                        .map(entry -> AuditLogEntry.of(entry, existing, about(entry, aboutInvoices, aboutDocuments)))
                        .toList(),
                found.size() > size ? page.getLast().position() : null);
    }

    private static AuditSubjects.@Nullable Subject about(
            Entry entry, Map<UUID, AuditSubjects.Subject> invoices, Map<UUID, AuditSubjects.Subject> documents) {
        if (isAbout(entry, INVOICE)) {
            return invoices.get(entry.targetId());
        }
        return isAbout(entry, DOCUMENT) ? documents.get(entry.targetId()) : null;
    }

    private static List<String> areas(@Nullable String area) {
        return area == null ? List.of() : List.of(area.split(","));
    }

    /**
     * The filtered entries as CSV, oldest first, with the full copies of who acted, deleted accounts included: what a
     * tax audit receives (GoBD, Datenzugriff). Every export is recorded in the log before it is returned (ADR 0028).
     */
    @PostMapping(value = "/audit-log/export", produces = "text/csv")
    @ApiResponse(
            responseCode = "200",
            content = @Content(mediaType = "text/csv", schema = @Schema(type = "string", format = "binary")))
    @RequiresPermission(Permission.VIEW_AUDIT_LOG)
    ResponseEntity<byte[]> exportAuditLog(
            @RequestParam(required = false) @Nullable @Pattern(regexp = AREAS) String area,
            @RequestParam(required = false) @Nullable UUID actor,
            @RequestParam(required = false) @Nullable Instant from,
            @RequestParam(required = false) @Nullable Instant until,
            @AuthenticationPrincipal Jwt accessToken) {
        var organization = currentOrganization.get();
        var userId = AccessTokenClaims.userId(accessToken);
        rateLimiter.consume(AuditLogRateLimits.EXPORT_PER_MEMBER, userId + ":" + organization.id());
        rateLimiter.consume(
                AuditLogRateLimits.EXPORT_PER_ORGANIZATION, organization.id().toString());
        var export = entries.export(
                organization.id(),
                new Filter(areas(area), actor, from, until),
                userId,
                organization.role().name());
        return ResponseEntity.ok()
                .contentType(new MediaType("text", "csv", StandardCharsets.UTF_8))
                .header(
                        HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.attachment()
                                .filename(fileName(export.head()))
                                .build()
                                .toString())
                .body(export.csv());
    }

    // Named after the head of the log it was read at, which its entry in the log names too: two exports of a day
    // neither overwrite each other in a download folder nor are mistaken for one another.
    private String fileName(@Nullable Long head) {
        var day = LocalDate.now(clock.withZone(BERLIN));
        return head == null ? "audit-log-" + day + ".csv" : "audit-log-" + day + "-up-to-" + head + ".csv";
    }

    /**
     * Recomputes the chain and names the first entry that does not match its hash, its predecessor or the next
     * position, if any. That shows an entry changed or removed by someone who left the rest of the chain as it was. It
     * does not show what someone with full access to the database covered by recomputing the hashes after it, nor
     * entries removed from the end: the daily signed head of the chain will show those (ADR 0018). So a chain without a
     * broken entry is consistent, not proven unchanged or complete (ADR 0027).
     */
    @GetMapping("/audit-log/check")
    @RequiresPermission(Permission.VIEW_AUDIT_LOG)
    AuditLogCheck checkAuditLog(@AuthenticationPrincipal Jwt accessToken) {
        var organizationId = currentOrganization.get().id();
        rateLimiter.consume(
                AuditLogRateLimits.CHECK_PER_MEMBER, AccessTokenClaims.userId(accessToken) + ":" + organizationId);
        rateLimiter.consume(AuditLogRateLimits.CHECK_PER_ORGANIZATION, organizationId.toString());
        var check = entries.check(organizationId);
        return new AuditLogCheck(check.checkedAt(), check.newest(), check.firstBroken());
    }

    private static boolean isMember(Entry entry) {
        return isAbout(entry, "member");
    }

    private static boolean isAbout(Entry entry, String targetType) {
        return targetType.equals(entry.targetType()) && entry.targetId() != null;
    }

    /**
     * @param checkedAt when the database took the entries it checked
     * @param checkedUpTo the position of the newest entry checked, null for an empty log
     * @param firstBroken the first position whose entry does not match its hash or its predecessor; null when none
     */
    record AuditLogCheck(
            Instant checkedAt,

            @Schema(
                    types = {"integer", "null"},
                    format = "int64")
            @Nullable
            Long checkedUpTo,

            @Schema(
                    types = {"integer", "null"},
                    format = "int64")
            @Nullable
            Long firstBroken) {}

    record AuditLogPage(
            List<AuditLogEntry> entries,

            @Schema(
                    types = {"integer", "null"},
                    format = "int64")
            @Nullable
            Long next) {}

    /**
     * An entry as the app shows it. A deleted account is neither named nor addressed, wherever it appears (ADR 0024):
     * its copy is kept only for audits, which get it through the export.
     *
     * @param actor who acted, null when nobody signed in did, such as an invitee declining through the link
     * @param targetId null for a deleted account, which is not to be told apart from others by its id
     * @param subject the member the entry is about, for member entries; without name or address in entries written
     *     before those were kept
     * @param about the invoice or document the entry is about, as it is now (ADR 0059); null for other entries, once it
     *     is gone, or for a reader who may not see documents
     */
    record AuditLogEntry(
            long position,
            Instant occurredAt,
            @Schema(types = {"object", "null"}) @Nullable Person actor,
            @Schema(types = {"string", "null"}) @Nullable String actorRole,
            String action,
            @Schema(types = {"string", "null"}) @Nullable String targetType,

            @Schema(
                    types = {"string", "null"},
                    format = "uuid")
            @Nullable
            UUID targetId,

            @Schema(types = {"object", "null"}) @Nullable Person subject,
            @Schema(types = {"object", "null"}) AuditSubjects.@Nullable Subject about,
            @Schema(types = {"object", "null"}) @Nullable Map<String, Object> oldValue,
            @Schema(types = {"object", "null"}) @Nullable Map<String, Object> newValue,
            String hash) {

        static AuditLogEntry of(Entry entry, Map<UUID, Profile> existing, AuditSubjects.@Nullable Subject about) {
            var actor = entry.actorId() == null
                    ? null
                    : existing.containsKey(entry.actorId())
                            // The copy of who acted then, not today's name.
                            ? new Person(
                                    entry.actorId(),
                                    entry.actorEmail(),
                                    entry.actorFirstName(),
                                    entry.actorLastName(),
                                    false)
                            : Person.DELETED;
            Person subject = null;
            var targetId = entry.targetId();
            if (isMember(entry)) {
                if (existing.containsKey(entry.targetId())) {
                    // The copy of the member then: a former member is not followed to a later name or address.
                    subject = new Person(
                            entry.targetId(),
                            entry.targetEmail(),
                            entry.targetFirstName(),
                            entry.targetLastName(),
                            false);
                } else {
                    subject = Person.DELETED;
                    targetId = null;
                }
            }
            return new AuditLogEntry(
                    entry.position(),
                    entry.occurredAt(),
                    actor,
                    entry.actorRole(),
                    entry.action(),
                    entry.targetType(),
                    targetId,
                    subject,
                    about,
                    entry.oldValue(),
                    entry.newValue(),
                    entry.hash());
        }
    }

    /** A person in an entry; for a deleted account only that it was one. */
    record Person(
            @Schema(
                    types = {"string", "null"},
                    format = "uuid")
            @Nullable
            UUID userId,

            @Schema(types = {"string", "null"}) @Nullable String email,
            @Schema(types = {"string", "null"}) @Nullable String firstName,
            @Schema(types = {"string", "null"}) @Nullable String lastName,
            boolean deleted) {

        static final Person DELETED = new Person(null, null, null, null, true);
    }
}
