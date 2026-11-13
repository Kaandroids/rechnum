package de.rechnum.identity;

import io.swagger.v3.oas.annotations.tags.Tag;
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
                .map(user -> new AccountResponse(user.getEmail()))
                .orElseThrow(InvalidRefreshTokenException::new);
    }

    // The name follows with #159; until then the email address is how the user is shown.
    record AccountResponse(String email) {}
}
