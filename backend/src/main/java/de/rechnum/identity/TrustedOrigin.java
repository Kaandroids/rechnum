package de.rechnum.identity;

import de.rechnum.RechnumProperties;
import java.util.Locale;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

/**
 * The origin of our own frontend. Endpoints that use the refresh cookie accept requests only from it (ADR 0009): the
 * browser attaches the cookie to requests from any page, but sets the Origin header itself, so scripts cannot fake it.
 */
@Component
class TrustedOrigin {

    private final String origin;

    TrustedOrigin(RechnumProperties properties) {
        var url = properties.frontendUrl();
        var port = url.getPort() == -1 ? "" : ":" + url.getPort();
        this.origin = (url.getScheme() + "://" + url.getHost() + port).toLowerCase(Locale.ROOT);
    }

    // A missing header or "null" (sandboxed pages, some redirects) never matches: browsers send the
    // origin on every POST, so its absence means the request did not come from our frontend.
    boolean matches(@Nullable String requestOrigin) {
        return origin.equals(requestOrigin);
    }
}
