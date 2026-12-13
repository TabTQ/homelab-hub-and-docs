package com.homelabhub.auth;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Collections;
import java.util.List;
import org.junit.jupiter.api.Test;

class TrustedProxyValveTest {

    private final IpRanges proxies = IpRanges.parse(List.of("127.0.0.1", "::1", "10.0.0.0/8"), "test");

    @Test
    void theHeaderIsIgnoredFromAnyoneElse() {
        assertThat(TrustedProxyValve.clientAddress("192.0.2.50", List.of("203.0.113.1"), proxies)).isEqualTo("192.0.2.50");
    }

    @Test
    void theFirstUntrustedHopFromTheRightIsTheClient() {
        assertThat(TrustedProxyValve.clientAddress("127.0.0.1", List.of("192.0.2.50"), proxies)).isEqualTo("192.0.2.50");
        // A client that sends its own X-Forwarded-For cannot hide behind it: the proxy appends the real address.
        assertThat(TrustedProxyValve.clientAddress("127.0.0.1", List.of("203.0.113.66", "192.0.2.50"), proxies)).isEqualTo("192.0.2.50");
        assertThat(TrustedProxyValve.clientAddress("127.0.0.1", List.of("192.0.2.50", "10.1.2.3"), proxies)).isEqualTo("192.0.2.50");
        assertThat(TrustedProxyValve.clientAddress("0:0:0:0:0:0:0:1", List.of("fd7a:115c:a1e0::9"), proxies)).isEqualTo("fd7a:115c:a1e0::9");
    }

    @Test
    void junkStopsTheWalk() {
        assertThat(TrustedProxyValve.clientAddress("127.0.0.1", List.of("192.0.2.50", "unknown"), proxies)).isEqualTo("127.0.0.1");
        assertThat(TrustedProxyValve.clientAddress("127.0.0.1", List.of("evil.example", "10.0.0.4"), proxies)).isEqualTo("10.0.0.4");
        assertThat(TrustedProxyValve.clientAddress("127.0.0.1", List.of(), proxies)).isEqualTo("127.0.0.1");
    }

    @Test
    void headerValuesAreSplitOnCommas() {
        assertThat(TrustedProxyValve.headerValues(Collections.enumeration(List.of("a, b", "c")))).containsExactly("a", "b", "c");
        assertThat(TrustedProxyValve.headerValues(null)).isEmpty();
    }
}
