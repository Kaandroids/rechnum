package de.rechnum.ratelimit;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class ClientAddressesTest {

    @Test
    void ipv4AddressesAreKeptAsTheyAre() {
        assertThat(ClientAddresses.limitKey("203.0.113.7")).isEqualTo("203.0.113.7");
    }

    @Test
    void ipv6AddressesInTheSame64ShareAKey() {
        assertThat(ClientAddresses.limitKey("2001:db8:1:2::1"))
                .isEqualTo(ClientAddresses.limitKey("2001:db8:1:2:ffff:ffff:ffff:ffff"))
                .isEqualTo("20010db800010002/64");
    }

    @Test
    void ipv6AddressesInDifferent64sHaveDifferentKeys() {
        assertThat(ClientAddresses.limitKey("2001:db8:1:2::1"))
                .isNotEqualTo(ClientAddresses.limitKey("2001:db8:1:3::1"));
    }

    @Test
    void ipv4MappedAddressesCountAsIpv4() {
        assertThat(ClientAddresses.limitKey("::ffff:203.0.113.7")).isEqualTo("203.0.113.7");
    }

    @Test
    void theZoneOfALinkLocalAddressIsIgnored() {
        assertThat(ClientAddresses.limitKey("fe80::1%eth0")).isEqualTo(ClientAddresses.limitKey("fe80::2"));
    }
}
