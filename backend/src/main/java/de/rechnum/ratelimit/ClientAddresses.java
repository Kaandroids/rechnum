package de.rechnum.ratelimit;

import jakarta.servlet.http.HttpServletRequest;

/** The address of the client that sent a request, used as key for per-IP limits. */
public final class ClientAddresses {

    private ClientAddresses() {}

    // TODO(#47): behind the load balancer this is the proxy; take the client from X-Forwarded-For.
    public static String of(HttpServletRequest request) {
        return request.getRemoteAddr();
    }
}
