package de.rechnum.audit;

import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * A change to record in an organization's audit log. Publish it inside the transaction of the change, while acting in
 * that organization.
 *
 * @param organizationId the organization whose data changed
 * @param actorId the user who made the change; null when nobody signed in did, such as an invitee declining through
 *     their link
 * @param actorRole the actor's role in the organization at the time, if they had one
 * @param action what happened, as {@code <subject>.<verb>}, such as {@code member.removed}
 * @param target the changed record
 * @param oldValue the values before the change, for changes and removals
 * @param newValue the values after the change, for creations and changes
 */
public record AuditEvent(
        UUID organizationId,
        @Nullable UUID actorId,
        @Nullable String actorRole,
        String action,
        Target target,
        @Nullable Map<String, ?> oldValue,
        @Nullable Map<String, ?> newValue) {

    /** A record of the organization, such as {@code member} with the user's id. */
    public record Target(String type, UUID id) {}
}
