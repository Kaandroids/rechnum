package de.rechnum.organization;

import de.rechnum.audit.AuditEvent;
import de.rechnum.audit.AuditEvent.Target;
import de.rechnum.tenancy.RowLevelSecurity;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class OrganizationService {

    private final OrganizationRepository organizations;
    private final MembershipRepository memberships;
    private final RowLevelSecurity rowLevelSecurity;
    private final ApplicationEventPublisher events;

    OrganizationService(
            OrganizationRepository organizations,
            MembershipRepository memberships,
            RowLevelSecurity rowLevelSecurity,
            ApplicationEventPublisher events) {
        this.organizations = organizations;
        this.memberships = memberships;
        this.rowLevelSecurity = rowLevelSecurity;
        this.events = events;
    }

    /**
     * Creates a company and makes its creator the owner, so every organization has an owner from the start; with what
     * else it gave when set up (ADR 0064), all in one transaction: a part refused sets up nothing.
     */
    @Transactional
    UserOrganization create(UUID userId, String name, Setup setup) {
        // Saving assigns the id without writing yet; both rows are written in the new organization.
        var organization = organizations.save(new Organization(name.strip(), OrganizationType.COMPANY));
        return rowLevelSecurity.inTenant(organization.getId(), () -> {
            memberships.saveAndFlush(new Membership(organization.getId(), userId, Role.OWNER));
            events.publishEvent(new AuditEvent(
                    organization.getId(),
                    userId,
                    Role.OWNER.name(),
                    "organization.created",
                    new Target("organization", organization.getId()),
                    null,
                    Map.of("name", organization.getName())));
            // In the new organization, so the settings it gave are written there, by its owner.
            events.publishEvent(new OrganizationSetUp(
                    organization.getId(),
                    userId,
                    Role.OWNER.name(),
                    organization.getName(),
                    setup.headOffice(),
                    setup.linesOfBusiness(),
                    setup.mainLineOfBusiness(),
                    setup.taxIds()));
            return new UserOrganization(organization.getId(), organization.getName(), Role.OWNER);
        });
    }

    /** What an organization gives when it is set up, beside its name (ADR 0064). */
    record Setup(
            OrganizationSetUp.@Nullable HeadOffice headOffice,
            List<OrganizationSetUp.LineOfBusiness> linesOfBusiness,
            @Nullable Integer mainLineOfBusiness,
            OrganizationSetUp.@Nullable TaxIds taxIds) {

        /** None of it, as before the four steps. */
        static final Setup NONE = new Setup(null, List.of(), null, null);
    }

    @Transactional(readOnly = true)
    List<UserOrganization> organizationsOf(UUID userId) {
        return memberships.findOrganizationsOfUser(userId);
    }
}
