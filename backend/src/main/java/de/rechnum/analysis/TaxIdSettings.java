package de.rechnum.analysis;

import de.rechnum.audit.AuditEvent;
import de.rechnum.organization.CurrentMember;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.Objects;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * The organization's tax ids in its settings (#442): once for all its sites, both optional. Checked as the analysis
 * checks those on invoices, so that it can later tell an invoice addressed to the organization (#443).
 */
@Service
class TaxIdSettings {

    private final JdbcClient jdbc;
    private final CurrentMember member;
    private final ApplicationEventPublisher events;
    private final Clock clock;

    TaxIdSettings(JdbcClient jdbc, CurrentMember member, ApplicationEventPublisher events, Clock clock) {
        this.jdbc = jdbc;
        this.member = member;
        this.events = events;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    OrganizationTaxIds read() {
        return jdbc.sql("select vat_id, tax_number from organization_tax_ids where tenant_id = ?")
                .param(member.organizationId())
                .query((row, number) -> new OrganizationTaxIds(row.getString("vat_id"), row.getString("tax_number")))
                .optional()
                .orElse(new OrganizationTaxIds(null, null));
    }

    /**
     * Sets both; blank is none. The same as they stand is no change and writes nothing.
     *
     * @throws ResponseStatusException 400 if the VAT id is not a German one or the tax number has not its digits
     */
    @Transactional
    OrganizationTaxIds change(@Nullable String vatId, @Nullable String taxNumber, UUID userId) {
        var next = new OrganizationTaxIds(vatIdOf(vatId), taxNumberOf(taxNumber));
        var organizationId = member.organizationId();
        // One change at a time per organization, each reading what the one before left: the audit entry's values before
        // are those that held (GoBD).
        jdbc.sql(
                        "insert into organization_tax_ids (tenant_id, changed_at) values (?, ?) on conflict (tenant_id) do nothing")
                .params(organizationId, OffsetDateTime.now(clock))
                .update();
        var before = jdbc.sql("select vat_id, tax_number from organization_tax_ids where tenant_id = ? for update")
                .param(organizationId)
                .query((row, number) -> new OrganizationTaxIds(row.getString("vat_id"), row.getString("tax_number")))
                .single();
        if (before.equals(next)) {
            return before;
        }
        jdbc.sql("""
                        update organization_tax_ids set vat_id = ?, tax_number = ?, changed_by = ?, changed_at = ?
                        where tenant_id = ?""")
                .params(next.vatId(), next.taxNumber(), userId, OffsetDateTime.now(clock), organizationId)
                .update();
        events.publishEvent(new AuditEvent(
                organizationId,
                userId,
                member.role(),
                "organization.tax_ids_changed",
                new AuditEvent.Target("organization", organizationId),
                values(before),
                values(next)));
        return next;
    }

    // A German organization's USt-IdNr.: DE, nine digits, the last a check digit; written without spaces, in capitals.
    private static @Nullable String vatIdOf(@Nullable String printed) {
        if (printed == null || printed.isBlank()) {
            return null;
        }
        var id = TaxIds.vatId(printed);
        if (id.doubt() != null || !Objects.requireNonNull(id.value()).startsWith("DE")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Not a German VAT id");
        }
        return id.value();
    }

    // Kept as the organization writes it, as its tax office prints it; it must have the digits of a German one.
    private static @Nullable String taxNumberOf(@Nullable String printed) {
        if (printed == null || printed.isBlank()) {
            return null;
        }
        var trimmed = printed.strip();
        if (trimmed.length() > 40 || TaxIds.taxNumber(trimmed).doubt() != null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Not a German tax number");
        }
        return trimmed;
    }

    // Null values are kept: the entry says a tax id was taken away.
    private static HashMap<String, @Nullable Object> values(OrganizationTaxIds ids) {
        var values = new HashMap<String, @Nullable Object>();
        values.put("vatId", ids.vatId());
        values.put("taxNumber", ids.taxNumber());
        return values;
    }

    /** The organization's tax ids; null where none is given. */
    record OrganizationTaxIds(
            @Schema(types = {"string", "null"}) @Nullable String vatId,
            @Schema(types = {"string", "null"}) @Nullable String taxNumber) {}
}
