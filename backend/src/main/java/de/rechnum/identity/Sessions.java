package de.rechnum.identity;

import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Sessions as other modules start them. */
@Service
public class Sessions {

    private final SessionService sessions;

    Sessions(SessionService sessions) {
        this.sessions = sessions;
    }

    /**
     * Signs in an account the caller has just created through a link sent to its address (ADR 0023), and returns the
     * value of the {@code Set-Cookie} header that carries the refresh token; the client gets its access token with a
     * refresh. Joins the caller's transaction, so the account and its session are kept or lost together.
     */
    @Transactional
    public String start(UUID userId) {
        return RefreshCookie.of(sessions.start(userId)).toString();
    }
}
