package de.rechnum.organization;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;
import java.util.UUID;

/** An organization as one of its members sees it, with the member's role there. */
record UserOrganization(UUID id, String name, Role role) {

    /**
     * The member's permissions, always those of their role. The frontend hides what they do not allow; the backend
     * checks them on every request (ADR 0022).
     */
    @JsonProperty
    @Schema(requiredMode = Schema.RequiredMode.REQUIRED)
    List<Permission> permissions() {
        return List.copyOf(role.permissions());
    }

    /** Nobody grants or takes a role above their own: only owners act on owners (ADR 0022). */
    void requireGrantable(Role role) {
        if (role.permissions().contains(Permission.MANAGE_OWNERS)
                && !permissions().contains(Permission.MANAGE_OWNERS)) {
            throw new PermissionDeniedException();
        }
    }
}
