package de.rechnum.identity;

import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** The signed-in user's own account, such as for the account menu. */
@Tag(name = "account")
@RestController
@RequestMapping("/api/account")
class AccountController {

    private final Accounts accounts;

    AccountController(Accounts accounts) {
        this.accounts = accounts;
    }

    // The account belongs to the user, not to an organization, so it is readable before one is selected.
    @GetMapping
    @WithoutOrganization
    AccountResponse account(@AuthenticationPrincipal Jwt accessToken) {
        return new AccountResponse(accounts.emailOf(AccessTokenClaims.userId(accessToken)));
    }

    // The name follows with #159; until then the email address is how the user is shown.
    record AccountResponse(String email) {}
}
