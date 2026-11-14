package de.rechnum.identity;

import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.jspecify.annotations.Nullable;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "account")
@RestController
@RequestMapping("/api/account")
class AccountController {

    private final UserRepository users;

    AccountController(UserRepository users) {
        this.users = users;
    }

    // The account belongs to the user, not to an organization, so it is readable before one is selected.
    @GetMapping
    @WithoutOrganization
    @Transactional(readOnly = true)
    AccountResponse currentAccount(@AuthenticationPrincipal Jwt accessToken) {
        // A deleted account's access token stays valid until it expires (ADR 0017); its session is over.
        return users.findById(AccessTokenClaims.userId(accessToken))
                .map(user -> new AccountResponse(
                        user.getEmail(),
                        user.getName().firstName(),
                        user.getName().lastName()))
                .orElseThrow(InvalidRefreshTokenException::new);
    }

    // Accounts made before names were asked have none (#159); they are shown by their email address.
    record AccountResponse(
            String email,
            @Schema(types = {"string", "null"}) @Nullable String firstName,
            @Schema(types = {"string", "null"}) @Nullable String lastName) {}
}
