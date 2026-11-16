package de.rechnum.organization;

import de.rechnum.audit.AuditEvent;
import de.rechnum.audit.AuditEvent.Target;
import de.rechnum.identity.Accounts;
import de.rechnum.identity.EmailAddresses;
import de.rechnum.identity.PersonName;
import de.rechnum.identity.SecureTokens;
import de.rechnum.organization.OrganizationMailEvents.InvitationDeclinedMailRequested;
import de.rechnum.organization.OrganizationMailEvents.InvitationMailRequested;
import de.rechnum.tenancy.RowLevelSecurity;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Invitations to join an organization (#114). The organization's side manages them; the invitee acts through the
 * emailed link alone, before they belong to the organization, so their side runs as the holder of that link.
 */
@Service
class InvitationService {

    // Invitations wait in a mailbox for days more often than registration links do.
    static final Duration VALIDITY = Duration.ofDays(7);
    // As long as a link is valid (#251): whoever looks at the open invitations within that time sees the decline. The
    // address is one the inviting members entered themselves; after that it stays only in the audit log, kept with the
    // organization's records (ADR 0017), not in the list (GDPR Art. 5(1)(c)).
    static final Duration DECLINED_SHOWN = VALIDITY;

    private final InvitationRepository invitations;
    private final MembershipRepository memberships;
    private final OrganizationRepository organizations;
    private final Accounts accounts;
    private final RowLevelSecurity rowLevelSecurity;
    private final ApplicationEventPublisher events;
    private final Clock clock;

    InvitationService(
            InvitationRepository invitations,
            MembershipRepository memberships,
            OrganizationRepository organizations,
            Accounts accounts,
            RowLevelSecurity rowLevelSecurity,
            ApplicationEventPublisher events,
            Clock clock) {
        this.invitations = invitations;
        this.memberships = memberships;
        this.organizations = organizations;
        this.accounts = accounts;
        this.rowLevelSecurity = rowLevelSecurity;
        this.events = events;
        this.clock = clock;
    }

    /**
     * Invites an email address, or renews its open invitation with the new role and a new link. Whether the address has
     * an account does not change the outcome, so inviting cannot be used to find out which addresses have one; members
     * of the organization are visible to the inviter anyway.
     */
    @Transactional
    void invite(UUID inviterId, UserOrganization organization, String email, Role role) {
        organization.requireGrantable(role);
        var normalizedEmail = EmailAddresses.normalize(email);
        var existingUser = accounts.findByEmail(normalizedEmail);
        if (existingUser.isPresent() && memberships.existsByTenantIdAndUserId(organization.id(), existingUser.get())) {
            throw new AlreadyMemberException();
        }

        var now = clock.instant();
        var token = SecureTokens.generate();
        var open = invitations.findOpen(organization.id(), normalizedEmail);
        Invitation invitation;
        if (open.isPresent()) {
            invitation = open.get();
            organization.requireGrantable(invitation.getRole());
            var before = values(invitation);
            invitation.renew(role, inviterId, SecureTokens.hash(token), now.plus(VALIDITY));
            audit(inviterId, organization, "invitation.renewed", invitation, before, values(invitation));
        } else {
            invitation = invitations.save(new Invitation(
                    organization.id(), normalizedEmail, role, inviterId, SecureTokens.hash(token), now.plus(VALIDITY)));
            audit(inviterId, organization, "invitation.created", invitation, null, values(invitation));
        }
        sendMail(invitation, organization.name(), token);
    }

    /** The open invitations, and those declined in the last week, which say so. */
    @Transactional(readOnly = true)
    List<OpenInvitation> openInvitations(UUID organizationId) {
        return invitations.findListed(organizationId, clock.instant().minus(DECLINED_SHOWN)).stream()
                .map(OpenInvitation::of)
                .toList();
    }

    /** Sends a new link; the old one stops working. */
    @Transactional
    void resend(UUID inviterId, UserOrganization organization, UUID invitationId) {
        var invitation = openInvitation(organization, invitationId);
        var token = SecureTokens.generate();
        var before = values(invitation);
        invitation.renew(
                invitation.getRole(),
                inviterId,
                SecureTokens.hash(token),
                clock.instant().plus(VALIDITY));
        audit(inviterId, organization, "invitation.resent", invitation, before, values(invitation));
        sendMail(invitation, organization.name(), token);
    }

    @Transactional
    void revoke(UUID actorId, UserOrganization organization, UUID invitationId) {
        var invitation = openInvitation(organization, invitationId);
        invitation.revoke(clock.instant());
        audit(actorId, organization, "invitation.revoked", invitation, values(invitation), null);
    }

    /**
     * What the invitee sees before answering. Whether the email has an account tells the page to ask them to sign in or
     * to choose a password; only the holder of the link, who received it at that address, learns it.
     */
    @Transactional(readOnly = true)
    InvitationPreview preview(String token) {
        var tokenHash = SecureTokens.hash(token);
        return rowLevelSecurity.asLinkHolder(tokenHash, () -> {
            var invitation = usableInvitation(tokenHash);
            return new InvitationPreview(
                    organizationName(invitation),
                    invitation.getEmail(),
                    invitation.getRole(),
                    accounts.findByEmail(invitation.getEmail()).isPresent(),
                    invitation.getExpiresAt());
        });
    }

    /** Joins the organization. Only the account of the invited email can accept, not whoever got hold of the link. */
    @Transactional
    UserOrganization accept(String token, UUID userId) {
        var tokenHash = SecureTokens.hash(token);
        return rowLevelSecurity.asLinkHolder(tokenHash, () -> {
            var invitation = usableInvitation(tokenHash);
            if (!accounts.emailOf(userId).equals(invitation.getEmail())) {
                throw new InvitationForAnotherAccountException();
            }
            return join(invitation, userId);
        });
    }

    /**
     * Creates the invitee's account, joins the organization and signs the invitee in, in one step. The link was sent to
     * the invited address, so it proves its owner just like a registration link does (ADR 0008, 0023). Returns the
     * refresh cookie for the response.
     */
    @Transactional
    String register(String token, String password, PersonName name) {
        var tokenHash = SecureTokens.hash(token);
        return rowLevelSecurity.asLinkHolder(tokenHash, () -> {
            var invitation = usableInvitation(tokenHash);
            if (accounts.findByEmail(invitation.getEmail()).isPresent()) {
                throw new AccountExistsException();
            }
            // In this transaction: an account a concurrent registration beat leaves no session behind.
            var signedIn = accounts.createVerifiedAndSignIn(invitation.getEmail(), password, name);
            join(invitation, signedIn.userId());
            return signedIn.refreshCookie();
        });
    }

    // No account needed: someone who does not want to join should not have to sign up to say so.
    @Transactional
    void decline(String token) {
        var tokenHash = SecureTokens.hash(token);
        rowLevelSecurity.asLinkHolder(tokenHash, () -> {
            var invitation = usableInvitation(tokenHash);
            return rowLevelSecurity.inTenant(invitation.getTenantId(), () -> {
                invitation.decline(clock.instant());
                invitations.flush();
                // Nobody signed in: the invitee answered through the link sent to the invited address.
                events.publishEvent(new AuditEvent(
                        invitation.getTenantId(),
                        null,
                        null,
                        "invitation.declined",
                        new Target("invitation", invitation.getId()),
                        values(invitation),
                        null));
                tellInviter(invitation);
                return null;
            });
        });
    }

    // Whoever sent the link that was answered learns of the decline (#251): the address in the email is one they
    // entered
    // themselves (GDPR Art. 6(1)(f)). Someone who has left the organization meanwhile is not told about it; the audit
    // log keeps it either way.
    private void tellInviter(Invitation invitation) {
        if (!memberships.existsByTenantIdAndUserId(invitation.getTenantId(), invitation.getInvitedBy())) {
            return;
        }
        var inviter = accounts.profilesOf(List.of(invitation.getInvitedBy())).get(invitation.getInvitedBy());
        if (inviter != null) {
            events.publishEvent(new InvitationDeclinedMailRequested(
                    invitation.getId(), inviter.email(), organizationName(invitation), invitation.getEmail()));
        }
    }

    // The link only lets the invitee read the invitation; joining writes in the organization.
    private UserOrganization join(Invitation invitation, UUID userId) {
        return rowLevelSecurity.inTenant(invitation.getTenantId(), () -> {
            if (memberships.existsByTenantIdAndUserId(invitation.getTenantId(), userId)) {
                throw new AlreadyMemberException();
            }
            memberships.save(new Membership(invitation.getTenantId(), userId, invitation.getRole()));
            invitation.accept(clock.instant());
            memberships.flush();
            events.publishEvent(new AuditEvent(
                    invitation.getTenantId(),
                    userId,
                    invitation.getRole().name(),
                    "member.joined",
                    new Target("member", userId),
                    null,
                    Map.of("role", invitation.getRole(), "invitation", invitation.getId())));
            return new UserOrganization(invitation.getTenantId(), organizationName(invitation), invitation.getRole());
        });
    }

    private String organizationName(Invitation invitation) {
        return rowLevelSecurity.inTenant(
                invitation.getTenantId(),
                () -> organizations
                        .findById(invitation.getTenantId())
                        .orElseThrow()
                        .getName());
    }

    private Invitation usableInvitation(String tokenHash) {
        Instant now = clock.instant();
        return invitations
                .findByTokenHash(tokenHash)
                .filter(invitation -> invitation.isUsable(now))
                .orElseThrow(InvalidInvitationException::new);
    }

    private Invitation openInvitation(UserOrganization organization, UUID invitationId) {
        var invitation =
                invitations.findOpenById(organization.id(), invitationId).orElseThrow(InvalidInvitationException::new);
        organization.requireGrantable(invitation.getRole());
        return invitation;
    }

    private void audit(
            UUID actorId,
            UserOrganization organization,
            String action,
            Invitation invitation,
            @Nullable Map<String, ?> oldValue,
            @Nullable Map<String, ?> newValue) {
        events.publishEvent(new AuditEvent(
                organization.id(),
                actorId,
                organization.role().name(),
                action,
                new Target("invitation", invitation.getId()),
                oldValue,
                newValue));
    }

    // The invited address stays in the audit log, also when the invitation was declined: the log has to show whom
    // access
    // to the organization's records was offered, by whom and when (GoBD), and is deleted with the organization's
    // records, not before (ADR 0017).
    private static Map<String, ?> values(Invitation invitation) {
        return Map.of(
                "email", invitation.getEmail(),
                "role", invitation.getRole(),
                "invitedBy", invitation.getInvitedBy(),
                "expiresAt", invitation.getExpiresAt());
    }

    private void sendMail(Invitation invitation, String organizationName, String token) {
        events.publishEvent(new InvitationMailRequested(
                invitation.getId(), invitation.getEmail(), organizationName, invitation.getRole(), token));
    }

    /**
     * An invitation not answered yet, or declined in the last week.
     *
     * @param declinedAt when it was declined; null while it is open
     */
    record OpenInvitation(
            UUID id,
            String email,
            Role role,
            Instant expiresAt,
            Instant createdAt,

            @Schema(
                    types = {"string", "null"},
                    format = "date-time")
            @Nullable
            Instant declinedAt) {

        static OpenInvitation of(Invitation invitation) {
            return new OpenInvitation(
                    invitation.getId(),
                    invitation.getEmail(),
                    invitation.getRole(),
                    invitation.getExpiresAt(),
                    invitation.getCreatedAt(),
                    invitation.getDeclinedAt());
        }
    }

    /** `expiresAt` tells the invitee how long the link works, so they can answer in time. */
    record InvitationPreview(String organizationName, String email, Role role, boolean hasAccount, Instant expiresAt) {}
}
