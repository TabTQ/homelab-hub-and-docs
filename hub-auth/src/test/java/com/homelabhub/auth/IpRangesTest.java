package com.homelabhub.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import org.junit.jupiter.api.Test;

class IpRangesTest {

    @Test
    void addressesAndRanges() {
        IpRanges r = IpRanges.parse(List.of("127.0.0.1", "::1", "192.0.2.0/24", "fd7a:115c:a1e0::/48", " 198.51.100.7/32 "), "test");
        assertThat(r.contains("127.0.0.1")).isTrue();
        assertThat(r.contains("127.0.0.2")).isFalse();
        assertThat(r.contains("0:0:0:0:0:0:0:1")).as("Tomcat's spelling of ::1").isTrue();
        assertThat(r.contains("192.0.2.200")).isTrue();
        assertThat(r.contains("192.0.3.1")).isFalse();
        assertThat(r.contains("fd7a:115c:a1e0:ab12::5")).isTrue();
        assertThat(r.contains("fd7a:115c:a1e1::5")).isFalse();
        assertThat(r.contains("198.51.100.7")).isTrue();
        assertThat(r.contains("::ffff:192.0.2.9")).as("IPv4-mapped").isTrue();
    }

    @Test
    void oddPrefixes() {
        IpRanges r = IpRanges.parse(List.of("100.64.0.0/10"), "test");
        assertThat(r.contains("100.64.0.1")).isTrue();
        assertThat(r.contains("100.127.255.255")).isTrue();
        assertThat(r.contains("100.128.0.0")).isFalse();
        assertThat(IpRanges.parse(List.of("0.0.0.0/0"), "t").contains("203.0.113.9")).isTrue();
    }

    @Test
    void namesAndJunkAreNeverLookedUpOrMatched() {
        IpRanges r = IpRanges.parse(List.of("192.0.2.0/24"), "test");
        assertThat(r.contains("localhost")).isFalse();
        assertThat(r.contains("example.com")).isFalse();
        assertThat(r.contains("192.0.2.1.example.com")).isFalse();
        assertThat(r.contains("")).isFalse();
        assertThat(r.contains(null)).isFalse();
        assertThat(IpRanges.literal("999.1.1.1")).isNull();
        assertThat(IpRanges.literal("1.2.3")).isNull();
        assertThat(IpRanges.literal("[::1]")).hasSize(16);
    }

    @Test
    void aTypoStopsStartupWithTheSettingName() {
        assertThatThrownBy(() -> IpRanges.parse(List.of("pi.example.lan"), "HUB_TRUSTED_PROXIES"))
                .hasMessageContaining("HUB_TRUSTED_PROXIES").hasMessageContaining("pi.example.lan");
        assertThatThrownBy(() -> IpRanges.parse(List.of("192.0.2.0/33"), "X")).hasMessageContaining("prefix");
        assertThatThrownBy(() -> IpRanges.parse(List.of("192.0.2.0/"), "X")).hasMessageContaining("prefix");
        assertThat(IpRanges.parse(null, "X").isEmpty()).isTrue();
        assertThat(IpRanges.parse(List.of(" ", ""), "X").isEmpty()).isTrue();
    }
}
