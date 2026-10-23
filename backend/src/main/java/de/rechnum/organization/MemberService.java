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
        var actor = lockAndCheck(actorId, organization);
        var member = member(organization, userId);
        actor.requireGrantable(member.getRole());
        actor.requireGrantable(role);
        var emails = accounts.emailsOf(List.of(userId, actorId));
        if (member.getRole() == Role.OWNER && role != Role.OWNER) {
            requireAnotherOwner(organization.id());
            // An owner who loses the role through someone else hears about it, so a takeover does not go unnoticed.
            if (!actorId.equals(userId)) {
                events.publishEvent(new OwnerDemotedMailRequested(
                        member.getId(), emails.get(userId), organization.name(), role, emails.get(actorId)));
            }
        }
        member.changeRole(role);
        return new Member(userId, emails.get(userId), role, member.getCreatedAt());
    }

    @Transactional
    void remove(UUID actorId, UserOrganization organization, UUID userId) {
        var actor = lockAndCheck(actorId, organization);
        var member = member(organization, userId);
        actor.requireGrantable(member.getRole());
        if (member.getRole() == Role.OWNER && !actorId.equals(userId)) {
            var emails = accounts.emailsOf(List.of(userId, actorId));
            delete(member);
            events.publishEvent(new OwnerRemovedMailRequested(
                    member.getId(), emails.get(userId), organization.name(), emails.get(actorId)));
        } else {
            delete(member);
        }
    }

    /** Leaving needs no permission: every member may leave, except the last owner. */
    @Transactional
    void leave(UUID userId, UserOrganization organization) {
        organizations.lock(organization.id()).orElseThrow();
        delete(member(organization, userId));
    }

    // Changes to the members of one organization run one after another, and each reads the memberships after taking
    // the lock: the actor may have lost their role, or the member theirs, while the request waited (#115).
    private UserOrganization lockAndCheck(UUID actorId, UserOrganization organization) {
        organizations.lock(organization.id()).orElseThrow();
        var actor = new UserOrganization(
                organization.id(),
                organization.name(),
                member(organization, actorId).getRole());
        if (!actor.permissions().contains(Permission.MANAGE_MEMBERS)) {
            throw new PermissionDeniedException();
        }
        return actor;
    }

    private void delete(Membership member) {
        if (member.getRole() == Role.OWNER) {
            requireAnotherOwner(member.getTenantId());
        }
        memberships.delete(member);
    }

    private Membership member(UserOrganization organization, UUID userId) {
        return memberships.findByTenantIdAndUserId(organization.id(), userId).orElseThrow(MemberNotFoundException::new);
    }

    // The lock is held, so no other change can remove an owner between this count and the commit.
    private void requireAnotherOwner(UUID organizationId) {
        if (memberships.countByTenantIdAndRole(organizationId, Role.OWNER) < 2) {
            throw new LastOwnerException();
        }
    }

    record Member(UUID userId, String email, Role role, Instant joinedAt) {}
}
