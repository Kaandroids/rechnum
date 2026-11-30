package de.rechnum.analysis;

import de.rechnum.organization.OrganizationSetUp;
import java.util.Arrays;
import org.jspecify.annotations.Nullable;
import org.springframework.context.event.EventListener;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/**
 * Writes what a new organization gave when it was set up (ADR 0064): its head office as its first site, its lines of
 * business and its tax ids, each by its setting's rules and with its audit and change-log entries (ADR 0051), by its
 * owner. In the transaction that creates it: a part refused is thrown and sets up nothing.
 */
@Component
class OrganizationSettingsSetup {

    private final SiteSettings sites;
    private final LinesOfBusinessSettings linesOfBusiness;
    private final TaxIdSettings taxIds;

    OrganizationSettingsSetup(SiteSettings sites, LinesOfBusinessSettings linesOfBusiness, TaxIdSettings taxIds) {
        this.sites = sites;
        this.linesOfBusiness = linesOfBusiness;
        this.taxIds = taxIds;
    }

    @EventListener
    void setUp(OrganizationSetUp setup) {
        var by = new SettingChanges.By(setup.organizationId(), setup.role(), setup.ownerId());
        var headOffice = setup.headOffice();
        if (headOffice != null) {
            // Named as the organization when set up, a value of its own afterwards (ADR 0064).
            sites.add(
                    new SiteSettings.Address(
                            setup.name(), headOffice.street(), headOffice.postcode(), headOffice.city()),
                    by);
        }
        if (!setup.linesOfBusiness().isEmpty()) {
            linesOfBusiness.change(
                    setup.linesOfBusiness().stream()
                            .map(line -> new LinesOfBusinessSettings.Line(code(line.code()), line.own()))
                            .toList(),
                    setup.mainLineOfBusiness(),
                    by);
        }
        var ids = setup.taxIds();
        if (ids != null) {
            taxIds.change(ids.vatId(), ids.taxNumber(), ids.smallBusiness(), by);
        }
    }

    private static LinesOfBusinessSettings.@Nullable LineOfBusiness code(@Nullable String code) {
        if (code == null) {
            return null;
        }
        return Arrays.stream(LinesOfBusinessSettings.LineOfBusiness.values())
                .filter(known -> known.name().equals(code))
                .findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "No such line of business"));
    }
}
