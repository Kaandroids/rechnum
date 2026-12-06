package de.rechnum.organization;

import de.rechnum.audit.AuditEvent;
import de.rechnum.audit.AuditEvent.Target;
import de.rechnum.tenancy.RowLevelSecurity;
import java.util.List;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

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
    UserOrganization create(UUID userId, String name, OrganizationType type, OrganizationSetUp.Given given) {
        // Advisor and bookkeeping firms come with mandates (ADR 0021): shown in the setup, not open yet.
        if (type != OrganizationType.COMPANY) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Only companies can be set up for now");
        }
        // The analysis tells an invoice to the organization by its head office, and proposes accounts by its lines of
        // business (ADR 0064): neither may be missing, as the settings keep both (ADR 0065).
        if (given.headOffice() == null || given.linesOfBusiness().isEmpty()) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "The head office and at least one line of business are required");
        }
        // Saving assigns the id without writing yet; both rows are written in the new organization.
        var organization = organizations.save(new Organization(name.strip(), type));
        return rowLevelSecurity.inTenant(organization.getId(), () -> {
            memberships.saveAndFlush(new Membership(organization.getId(), userId, Role.OWNER));
            // By its id only, as the settings' entries do (ADR 0051): a sole trader's name is personal data that must
            // be erasable (GDPR Art. 17), while the audit log can never be changed (ADR 0016). The log needs no name to
            // say what happened, as the page names the organization live; unlike an invited address, which it keeps
            // to show whom access was offered (InvitationService).
            events.publishEvent(new AuditEvent(
                    organization.getId(),
                    userId,
                    Role.OWNER.name(),
                    "organization.created",
                    new Target("organization", organization.getId()),
                    null,
                    null));
            // In the new organization, so the settings it gave are written there, by its owner.
            events.publishEvent(new OrganizationSetUp(
                    organization.getId(), userId, Role.OWNER.name(), organization.getName(), given));
            return new UserOrganization(organization.getId(), organization.getName(), Role.OWNER);
        });
    }

    @Transactional(readOnly = true)
    List<UserOrganization> organizationsOf(UUID userId) {
        return memberships.findOrganizationsOfUser(userId);
    }
}
