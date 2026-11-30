package de.rechnum.analysis;

import de.rechnum.organization.CurrentMember;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * The organization's tax ids in its settings (#442): once for all its sites, both optional. Checked as the analysis
 * checks those on invoices, so that it can later tell an invoice addressed to the organization (#443). With them,
 * whether the organization is a small business under § 19 UStG (#514): it charges no VAT and cannot deduct input tax
 * from invoices to it (§ 19 Abs. 1 UStG). A change goes in the change log, its audit entry names the fields only (ADR
 * 0051).
 */
@Service
class TaxIdSettings {

    private final JdbcClient jdbc;
    private final CurrentMember member;
    private final SettingChanges changes;

    TaxIdSettings(JdbcClient jdbc, CurrentMember member, SettingChanges changes) {
        this.jdbc = jdbc;
        this.member = member;
        this.changes = changes;
    }

    @Transactional(readOnly = true)
    OrganizationTaxIds read() {
        return read(member.organizationId());
    }

    /** In the organization given, as the account assignment reads it outside a request. */
    OrganizationTaxIds read(UUID organizationId) {
        return jdbc.sql("select vat_id, tax_number, small_business from organization_tax_ids where tenant_id = ?")
                .param(organizationId)
                .query((row, number) -> new OrganizationTaxIds(
                        row.getString("vat_id"), row.getString("tax_number"), row.getBoolean("small_business")))
                .optional()
                .orElse(new OrganizationTaxIds(null, null, false));
    }

    /**
     * Sets both tax ids; blank is none. The small-business choice is set when given and kept as it stands when not. The
     * same as they stand is no change and writes nothing.
     *
     * @throws ResponseStatusException 400 if the VAT id is not a German one or the tax number has not its digits
     */
    @Transactional
    OrganizationTaxIds change(
            @Nullable String vatId, @Nullable String taxNumber, @Nullable Boolean smallBusiness, UUID userId) {
        return change(vatId, taxNumber, smallBusiness, changes.by(userId));
    }

    /** As {@link #change(String, String, Boolean, UUID)}, by someone acting in an organization given (ADR 0064). */
    @Transactional
    OrganizationTaxIds change(
            @Nullable String vatId, @Nullable String taxNumber, @Nullable Boolean smallBusiness, SettingChanges.By by) {
        var vat = vatIdOf(vatId);
        var tax = taxNumberOf(taxNumber);
        var organizationId = by.organizationId();
        // One change at a time per organization, each reading what the one before left: the change log's values before
        // are those that held (GoBD). A lock of its own, so that setting none where none is set writes no row.
        jdbc.sql("select pg_advisory_xact_lock(hashtextextended('tax-ids:' || cast(? as text), 0))")
                .param(organizationId)
                .query((row, number) -> 0)
                .single();
        var before = read(organizationId);
        var next = new OrganizationTaxIds(vat, tax, smallBusiness == null ? before.smallBusiness() : smallBusiness);
        if (before.equals(next)) {
            return before;
        }
        jdbc.sql("""
                        insert into organization_tax_ids (tenant_id, vat_id, tax_number, small_business)
                        values (?, ?, ?, ?)
                        on conflict (tenant_id) do update set vat_id = excluded.vat_id, tax_number = excluded.tax_number,
                            small_business = excluded.small_business""")
                .params(organizationId, next.vatId(), next.taxNumber(), next.smallBusiness())
                .update();
        changes.record("organization.tax_ids_changed", null, values(before), values(next), by);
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
        if (TaxIds.taxNumber(trimmed).doubt() != null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Not a German tax number");
        }
        return trimmed;
    }

    private static Map<String, @Nullable String> values(OrganizationTaxIds ids) {
        var values = new LinkedHashMap<String, @Nullable String>();
        values.put("vatId", ids.vatId());
        values.put("taxNumber", ids.taxNumber());
        values.put("smallBusiness", String.valueOf(ids.smallBusiness()));
        return values;
    }

    /** The organization's tax ids, null where none is given, and whether it is a small business (§ 19 UStG). */
    record OrganizationTaxIds(
            @Schema(types = {"string", "null"}) @Nullable String vatId,
            @Schema(types = {"string", "null"}) @Nullable String taxNumber,
            boolean smallBusiness) {}
}
