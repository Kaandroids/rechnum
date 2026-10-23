package de.rechnum.organization;

import de.rechnum.identity.Accounts;
import de.rechnum.organization.OrganizationMailEvents.OwnerDemotedMailRequested;
import de.rechnum.organization.OrganizationMailEvents.OwnerRemovedMailRequested;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * The members of an organization (#115). Every organization keeps at least one owner, so somebody can always manage it
 * and its archive (ADR 0016). There is no separate transfer of ownership: making another member an owner does that.
 */
@Service
class MemberService {

    private final MembershipRepository memberships;
    private final OrganizationRepository organizations;
    private final Accounts accounts;
    private final ApplicationEventPublisher events;

    MemberService(
            MembershipRepository memberships,
            OrganizationRepository organizations,
            Accounts accounts,
            ApplicationEventPublisher events) {
        this.memberships = memberships;
        this.organizations = organizations;
        this.accounts = accounts;
        this.events = events;
    }

    @Transactional(readOnly = true)
    List<Member> members(UUID organizationId) {
        var members = memberships.findAllByTenantIdOrderByCreatedAtAscIdAsc(organizationId);
        var emails =
                accounts.emailsOf(members.stream().map(Membership::getUserId).toList());
        return members.stream()
                .map(member -> new Member(
                        member.getUserId(), emails.get(member.getUserId()), member.getRole(), member.getCreatedAt()))
                .toList();
    }

    @Transactional
    Member changeRole(UUID actorId, UserOrganization organization, UUID userId, Role role) {
        var member = member(organization, userId);
        organization.requireGrantable(member.getRole());
        organization.requireGrantable(role);
        var email = accounts.emailOf(userId);
        if (member.getRole() == Role.OWNER && role != Role.OWNER) {
            requireAnotherOwner(organization.id());
            // An owner who loses the role through someone else hears about it, so a takeover does not go unnoticed.
            if (!actorId.equals(userId)) {
                events.publishEvent(new OwnerDemotedMailRequested(
                        member.getId(), email, organization.name(), role, accounts.emailOf(actorId)));
            }
        }
        member.changeRole(role);
        return new Member(userId, email, role, member.getCreatedAt());
    }

    @Transactional
    void remove(UUID actorId, UserOrganization organization, UUID userId) {
        var member = member(organization, userId);
        organization.requireGrantable(member.getRole());
        if (member.getRole() == Role.OWNER) {
            requireAnotherOwner(organization.id());
            if (!actorId.equals(userId)) {
                events.publishEvent(new OwnerRemovedMailRequested(
                        member.getId(), accounts.emailOf(userId), organization.name(), accounts.emailOf(actorId)));
            }
        }
        memberships.delete(member);
    }

    /** Leaving needs no permission: every member may leave, except the last owner. */
    @Transactional
    void leave(UUID userId, UserOrganization organization) {
        var member = member(organization, userId);
        if (member.getRole() == Role.OWNER) {
            requireAnotherOwner(organization.id());
        }
        memberships.delete(member);
    }

    private Membership member(UserOrganization organization, UUID userId) {
        return memberships.findByTenantIdAndUserId(organization.id(), userId).orElseThrow(MemberNotFoundException::new);
    }

    // Counted under a lock: two owners demoting each other at once would otherwise both still see the other one.
    private void requireAnotherOwner(UUID organizationId) {
        organizations.lock(organizationId).orElseThrow();
        if (memberships.countByTenantIdAndRole(organizationId, Role.OWNER) < 2) {
            throw new LastOwnerException();
        }
    }

    record Member(UUID userId, String email, Role role, Instant joinedAt) {}
}
