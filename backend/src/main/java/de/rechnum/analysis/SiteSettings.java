package de.rechnum.analysis;

import de.rechnum.organization.CurrentMember;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * The organization's sites in its settings (#442): every address invoices may be sent to, so that the analysis can
 * later tell an invoice addressed to the organization (#443). One of them is the head office while any is left: the
 * first added, or the one made it. It stays: another site is made the head office before it is removed (ADR 0065).
 */
@Service
class SiteSettings {

    /** More addresses than any organization rechnum serves has; a bound on what one request may pile up. */
    static final int MOST = 100;

    private final JdbcClient jdbc;
    private final CurrentMember member;
    private final SettingChanges changes;

    SiteSettings(JdbcClient jdbc, CurrentMember member, SettingChanges changes) {
        this.jdbc = jdbc;
        this.member = member;
        this.changes = changes;
    }

    /** The head office first, then the others in the order they were added. */
    @Transactional(readOnly = true)
    List<Site> read() {
        return read(member.organizationId());
    }

    private List<Site> read(UUID organizationId) {
        return jdbc.sql("""
                        select id, name, street, postcode, city, country, head_office from organization_sites
                        where tenant_id = ? order by head_office desc, created_at, id""")
                .param(organizationId)
                .query((row, number) -> new Site(
                        row.getObject("id", UUID.class),
                        row.getString("name"),
                        row.getString("street"),
                        row.getString("postcode"),
                        row.getString("city"),
                        row.getString("country"),
                        row.getBoolean("head_office")))
                .list();
    }

    /** The first site is the head office. */
    @Transactional
    List<Site> add(Address address, UUID userId) {
        return add(address, changes.by(userId));
    }

    /** As {@link #add(Address, UUID)}, by someone acting in an organization given, as when it is set up (ADR 0064). */
    @Transactional
    List<Site> add(Address address, SettingChanges.By by) {
        lock(by.organizationId());
        var sites = read(by.organizationId());
        if (sites.size() >= MOST) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "The organization has as many sites as it may");
        }
        var headOffice = sites.isEmpty();
        var id = jdbc.sql("""
                        insert into organization_sites (tenant_id, name, street, postcode, city, head_office)
                        values (?, ?, ?, ?, ?, ?) returning id""")
                .params(
                        by.organizationId(),
                        address.name(),
                        address.street(),
                        address.postcode(),
                        address.city(),
                        headOffice)
                .query(UUID.class)
                .single();
        changes.record("organization.site_added", id, Map.of(), values(address, headOffice), by);
        return read(by.organizationId());
    }

    /** The same as it stands is no change and writes nothing. */
    @Transactional
    List<Site> change(UUID siteId, Address address, UUID userId) {
        lock();
        var before = find(read(), siteId);
        if (before.address().equals(address)) {
            return read();
        }
        jdbc.sql("update organization_sites set name = ?, street = ?, postcode = ?, city = ? where id = ?")
                .params(address.name(), address.street(), address.postcode(), address.city(), siteId)
                .update();
        changes.record(
                "organization.site_changed",
                siteId,
                values(before.address(), before.headOffice()),
                values(address, before.headOffice()),
                userId);
        return read();
    }

    @Transactional
    List<Site> makeHeadOffice(UUID siteId, UUID userId) {
        lock();
        var sites = read();
        var site = find(sites, siteId);
        if (site.headOffice()) {
            return sites;
        }
        jdbc.sql("update organization_sites set head_office = false where tenant_id = ? and head_office")
                .param(member.organizationId())
                .update();
        jdbc.sql("update organization_sites set head_office = true where id = ?")
                .param(siteId)
                .update();
        changes.recordHeadOffice(
                sites.getFirst().headOffice() ? sites.getFirst().id() : null, siteId, userId);
        return read();
    }

    /**
     * Removes a site other than the head office. The head office stays, as the setup requires it (ADR 0065, #525): an
     * invoice is told to be addressed to the organization by it (#443).
     *
     * @throws ResponseStatusException 409 for the head office: another site is to be made the head office first
     */
    @Transactional
    List<Site> remove(UUID siteId, UUID userId) {
        lock();
        var site = find(read(), siteId);
        if (site.headOffice()) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT, "The head office stays: make another site the head office first");
        }
        jdbc.sql("delete from organization_sites where id = ?").param(siteId).update();
        changes.record("organization.site_removed", siteId, values(site.address(), false), Map.of(), userId);
        return read();
    }

    // One change at a time per organization: a removal reads the head office as the change before it left it.
    private void lock() {
        lock(member.organizationId());
    }

    private void lock(UUID organizationId) {
        jdbc.sql("select pg_advisory_xact_lock(hashtextextended('sites:' || cast(? as text), 0))")
                .param(organizationId)
                .query((row, number) -> 0)
                .single();
    }

    private static Site find(List<Site> sites, UUID siteId) {
        return sites.stream()
                .filter(site -> site.id().equals(siteId))
                .findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "No such site"));
    }

    // Being the head office is said only of the one that is it; the others say nothing of it.
    private static Map<String, @Nullable String> values(Address address, boolean headOffice) {
        var values = new LinkedHashMap<String, @Nullable String>();
        values.put("name", address.name());
        values.put("street", address.street());
        values.put("postcode", address.postcode());
        values.put("city", address.city());
        values.put("headOffice", headOffice ? "true" : null);
        return values;
    }

    /** What the organization says of a site; blank parts as empty texts. */
    record Address(String name, String street, String postcode, String city) {}

    /**
     * A site, as on invoices to it.
     *
     * @param country its ISO code; DE for now
     */
    record Site(UUID id, String name, String street, String postcode, String city, String country, boolean headOffice) {

        Address address() {
            return new Address(name, street, postcode, city);
        }
    }
}
