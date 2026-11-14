package de.rechnum.organization;

import de.rechnum.audit.AuditEvent;
import de.rechnum.audit.AuditEvent.Target;
import de.rechnum.identity.Accounts;
import de.rechnum.organization.OrganizationMailEvents.OwnerDemotedMailRequested;
import de.rechnum.organization.OrganizationMailEvents.OwnerRemovedMailRequested;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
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
        var profiles =
                accounts.profilesOf(members.stream().map(Membership::getUserId).toList());
        return members.stream()
                // An account deleted after the memberships were read is no longer a member (ADR 0017).
                .filter(member -> profiles.containsKey(member.getUserId()))
                .map(member -> Member.of(
                        member.getUserId(), profiles.get(member.getUserId()), member.getRole(), member.getCreatedAt()))
                .toList();
    }

    @Transactional
    Member changeRole(UUID actorId, UserOrganization organization, UUID userId, Role role) {
        var actor = lockAndCheck(actorId, organization);
        var member = member(organization, userId);
        actor.requireGrantable(member.getRole());
        actor.requireGrantable(role);
        var oldRole = member.getRole();
        var profiles = accounts.profilesOf(List.of(userId, actorId));
        // Nothing changes, so nothing is recorded, for example when a client repeats the request.
        if (oldRole == role) {
            return Member.of(userId, profiles.get(userId), role, member.getCreatedAt());
        }
        if (oldRole == Role.OWNER) {
            requireAnotherOwner(organization.id());
        }
        member.changeRole(role);
        audit(
                organization.id(),
                actorId,
                actor.role(),
                "member.role_changed",
                userId,
                Map.of("role", oldRole),
                Map.of("role", role));
        // An owner who loses the role through someone else hears about it, so a takeover does not go unnoticed.
        if (oldRole == Role.OWNER && !actorId.equals(userId)) {
            events.publishEvent(new OwnerDemotedMailRequested(
                    member.getId(),
                    profiles.get(userId).email(),
                    organization.name(),
                    role,
                    profiles.get(actorId).email()));
        }
        return Member.of(userId, profiles.get(userId), role, member.getCreatedAt());
    }

    @Transactional
    void remove(UUID actorId, UserOrganization organization, UUID userId) {
        var actor = lockAndCheck(actorId, organization);
        var member = member(organization, userId);
        actor.requireGrantable(member.getRole());
        delete(member);
        audit(
                organization.id(),
                actorId,
                actor.role(),
                "member.removed",
                userId,
                Map.of("role", member.getRole()),
                null);
        if (member.getRole() == Role.OWNER && !actorId.equals(userId)) {
            var profiles = accounts.profilesOf(List.of(userId, actorId));
            events.publishEvent(new OwnerRemovedMailRequested(
                    member.getId(),
                    profiles.get(userId).email(),
                    organization.name(),
                    profiles.get(actorId).email()));
        }
    }

    /** Leaving needs no permission: every member may leave, except the last owner. */
    @Transactional
    void leave(UUID userId, UserOrganization organization) {
        organizations.lock(organization.id()).orElseThrow();
        var member = member(organization, userId);
        delete(member);
        audit(
                organization.id(),
                userId,
                member.getRole(),
                "member.left",
                userId,
                Map.of("role", member.getRole()),
                null);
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

    private void audit(
            UUID organizationId,
            UUID actorId,
            Role actorRole,
            String action,
            UUID userId,
            @Nullable Map<String, ?> oldValue,
            @Nullable Map<String, ?> newValue) {
        events.publishEvent(new AuditEvent(
                organizationId, actorId, actorRole.name(), action, new Target("member", userId), oldValue, newValue));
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

    // Members who joined before names were asked have none (#159); they are shown by their email address.
    record Member(
            UUID userId,
            String email,
            @Schema(types = {"string", "null"}) @Nullable String firstName,
            @Schema(types = {"string", "null"}) @Nullable String lastName,
            Role role,
            Instant joinedAt) {

        static Member of(UUID userId, Accounts.Profile profile, Role role, Instant joinedAt) {
            return new Member(
                    userId,
                    profile.email(),
                    profile.name().firstName(),
                    profile.name().lastName(),
                    role,
                    joinedAt);
        }
    }
}
