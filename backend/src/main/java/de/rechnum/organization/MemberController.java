package de.rechnum.organization;

import de.rechnum.identity.AccessTokenClaims;
import de.rechnum.organization.MemberService.Member;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

// The members of the selected organization. Acting on an owner, or making someone one, also needs the permission to
// manage owners.
@Tag(name = "members")
@RestController
@RequestMapping("/api/organizations/current")
class MemberController {

    private final MemberService members;
    private final CurrentOrganization currentOrganization;

    MemberController(MemberService members, CurrentOrganization currentOrganization) {
        this.members = members;
        this.currentOrganization = currentOrganization;
    }

    @GetMapping("/members")
    @RequiresPermission(Permission.VIEW_ORGANIZATION)
    List<Member> listMembers() {
        return members.members(currentOrganization.get().id());
    }

    @PutMapping("/members/{userId}/role")
    @RequiresPermission(Permission.MANAGE_MEMBERS)
    Member changeMemberRole(
            @PathVariable UUID userId,
            @Valid @RequestBody ChangeRoleRequest request,
            @AuthenticationPrincipal Jwt accessToken) {
        return members.changeRole(
                AccessTokenClaims.userId(accessToken), currentOrganization.get(), userId, request.role());
    }

    @DeleteMapping("/members/{userId}")
    @RequiresPermission(Permission.MANAGE_MEMBERS)
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void removeMember(@PathVariable UUID userId, @AuthenticationPrincipal Jwt accessToken) {
        members.remove(AccessTokenClaims.userId(accessToken), currentOrganization.get(), userId);
    }

    // Every member may leave; the permission only makes sure they are one.
    @PostMapping("/leave")
    @RequiresPermission(Permission.VIEW_ORGANIZATION)
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void leaveOrganization(@AuthenticationPrincipal Jwt accessToken) {
        members.leave(AccessTokenClaims.userId(accessToken), currentOrganization.get());
    }

    record ChangeRoleRequest(@NotNull Role role) {}
}
