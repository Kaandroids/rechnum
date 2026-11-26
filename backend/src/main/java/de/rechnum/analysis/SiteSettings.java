package de.rechnum.analysis;

import de.rechnum.audit.AuditEvent;
import de.rechnum.organization.CurrentMember;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * The organization's sites in its settings (#442): every address invoices may be sent to, so that the analysis can
 * later tell an invoice addressed to the organization (#443). One of them is the head office while any is left: the
 * first added, or the one made it; removing it makes the oldest left the head office.
 */
@Service
class SiteSettings {

    /** More addresses than any organization rechnum serves has; a bound on what one request may pile up. */
    static final int MOST = 100;

    private final JdbcClient jdbc;
    private final CurrentMember member;
    private final ApplicationEventPublisher events;

    SiteSettings(JdbcClient jdbc, CurrentMember member, ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.member = member;
        this.events = events;
    }

    /** The head office first, then the others in the order they were added. */
    @Transactional(readOnly = true)
    List<Site> read() {
        return jdbc.sql("""
                        select id, name, street, postcode, city, country, head_office from organization_sites
                        where tenant_id = ? order by head_office desc, created_at, id""")
                .param(member.organizationId())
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
        lock();
        var sites = read();
        if (sites.size() >= MOST) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "The organization has as many sites as it may");
        }
        var id = jdbc.sql("""
                        insert into organization_sites (tenant_id, name, street, postcode, city, head_office)
                        values (?, ?, ?, ?, ?, ?) returning id""")
                .params(
                        member.organizationId(),
                        address.name(),
                        address.street(),
                        address.postcode(),
                        address.city(),
                        sites.isEmpty())
                .query(UUID.class)
                .single();
        audit("organization.site_added", id, null, values(address, sites.isEmpty()), userId);
        return read();
    }

    /** The same as it stands is no change and writes nothing. */
    @Transactional
    List<Site> change(UUID siteId, Address address, UUID userId) {
        lock();
        var before = site(siteId);
        if (before.address().equals(address)) {
            return read();
        }
        jdbc.sql("update organization_sites set name = ?, street = ?, postcode = ?, city = ? where id = ?")
                .params(address.name(), address.street(), address.postcode(), address.city(), siteId)
                .update();
        audit(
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
        var site = site(siteId);
        if (site.headOffice()) {
            return read();
        }
        var previous = read().getFirst();
        jdbc.sql("update organization_sites set head_office = false where tenant_id = ? and head_office")
                .param(member.organizationId())
                .update();
        jdbc.sql("update organization_sites set head_office = true where id = ?")
                .param(siteId)
                .update();
        audit(
                "organization.head_office_changed",
                siteId,
                Map.of("name", previous.name()),
                Map.of("name", site.name()),
                userId);
        return read();
    }

    // The head office goes last: while any site is left, the oldest of them takes its place.
    @Transactional
    List<Site> remove(UUID siteId, UUID userId) {
        lock();
        var site = site(siteId);
        jdbc.sql("delete from organization_sites where id = ?").param(siteId).update();
        audit("organization.site_removed", siteId, values(site.address(), site.headOffice()), null, userId);
        if (site.headOffice()) {
            var rest = read();
            if (!rest.isEmpty()) {
                var next = rest.getFirst();
                jdbc.sql("update organization_sites set head_office = true where id = ?")
                        .param(next.id())
                        .update();
                audit(
                        "organization.head_office_changed",
                        next.id(),
                        Map.of("name", site.name()),
                        Map.of("name", next.name()),
                        userId);
            }
        }
        return read();
    }

    // One change at a time per organization: two removals at once leave a head office, and the log says each.
    private void lock() {
        jdbc.sql("select pg_advisory_xact_lock(hashtextextended('sites:' || cast(? as text), 0))")
                .param(member.organizationId())
                .query((row, number) -> 0)
                .single();
    }

    private Site site(UUID siteId) {
        return read().stream()
                .filter(site -> site.id().equals(siteId))
                .findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "No such site"));
    }

    private void audit(
            String action, UUID siteId, @Nullable Map<String, ?> before, @Nullable Map<String, ?> after, UUID userId) {
        events.publishEvent(new AuditEvent(
                member.organizationId(),
                userId,
                member.role(),
                action,
                new AuditEvent.Target("site", siteId),
                before,
                after));
    }

    private static Map<String, Object> values(Address address, boolean headOffice) {
        return Map.of(
                "name", address.name(),
                "street", address.street(),
                "postcode", address.postcode(),
                "city", address.city(),
                "headOffice", headOffice);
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
