package de.rechnum.ratelimit;

import jakarta.servlet.http.HttpServletRequest;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.util.Arrays;
import java.util.HexFormat;

/** The address of the client that sent a request, used as key for per-IP limits. */
public final class ClientAddresses {

    // A provider assigns at least a /64 to one customer, who can use any address in it (ADR 0015).
    private static final int IPV6_PREFIX_BYTES = 8;

    private ClientAddresses() {}

    // TODO(#47): behind the load balancer this is the proxy; take the client from X-Forwarded-For.
    public static String of(HttpServletRequest request) {
        return limitKey(request.getRemoteAddr());
    }

    /** IPv4 addresses as they are, IPv6 addresses as their /64 network. */
    static String limitKey(String address) {
        // A literal is parsed without a DNS lookup; IPv4-mapped IPv6 addresses come back as IPv4.
        var parsed = InetAddress.ofLiteral(withoutZone(address));
        if (parsed instanceof Inet6Address) {
            var prefix = Arrays.copyOf(parsed.getAddress(), IPV6_PREFIX_BYTES);
            return HexFormat.of().formatHex(prefix) + "/64";
        }
        return parsed.getHostAddress();
    }

    private static String withoutZone(String address) {
        var zone = address.indexOf('%');
        return zone < 0 ? address : address.substring(0, zone);
    }
}
