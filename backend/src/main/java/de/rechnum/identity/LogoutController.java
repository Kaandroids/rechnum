package de.rechnum.identity;

import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

// Signing in and selecting an organization come before acting in one (ADR 0022).
@Tag(name = "auth")
@WithoutOrganization
@RestController
@RequestMapping("/api/auth")
class LogoutController {

    private final SessionService sessions;

    LogoutController(SessionService sessions) {
        this.sessions = sessions;
    }

    // Authenticated by the access token, not the refresh cookie, which the browser does not send
    // here (ADR 0010).
    @PostMapping("/logout")
    // Also tells springdoc the status, which it cannot read from the ResponseEntity.
    @ResponseStatus(HttpStatus.NO_CONTENT)
    ResponseEntity<Void> logout(@AuthenticationPrincipal Jwt accessToken) {
        sessions.end(AccessTokenClaims.sessionId(accessToken));
        return ResponseEntity.noContent()
                .header(HttpHeaders.SET_COOKIE, RefreshCookie.cleared().toString())
                .build();
    }
}
