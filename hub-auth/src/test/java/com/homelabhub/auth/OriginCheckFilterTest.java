package com.homelabhub.auth;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;

/** Suggestion 3: every write must come from our own pages. */
class OriginCheckFilterTest {

    private final HostAllowlist allow = new HostAllowlist(List.of("pi.example-tailnet.ts.net"));

    @Test
    void sameOriginWritesPass() {
        assertThat(OriginCheckFilter.acceptable("http://192.0.2.5:3010", null, "192.0.2.5:3010", allow)).isTrue();
        assertThat(OriginCheckFilter.acceptable("https://pi.example-tailnet.ts.net", null, "pi.example-tailnet.ts.net", allow)).isTrue();
        assertThat(OriginCheckFilter.acceptable("https://pi.example-tailnet.ts.net", null, "127.0.0.1:3010", allow)).isTrue();
    }

    @Test
    void anotherPortOrSiteIsRefused() {
        assertThat(OriginCheckFilter.acceptable("http://192.0.2.5:8080", null, "192.0.2.5:3010", allow)).isFalse();
        assertThat(OriginCheckFilter.acceptable("https://evil.example", null, "192.0.2.5:3010", allow)).isFalse();
        assertThat(OriginCheckFilter.acceptable("null", null, "192.0.2.5:3010", allow)).as("sandboxed frame").isFalse();
    }

    @Test
    void refererIsTheFallback() {
        assertThat(OriginCheckFilter.acceptable(null, "http://192.0.2.5:3010/#/config", "192.0.2.5:3010", allow)).isTrue();
        assertThat(OriginCheckFilter.acceptable(null, "http://192.0.2.5:8080/x", "192.0.2.5:3010", allow)).isFalse();
        assertThat(OriginCheckFilter.acceptable(null, "not a url", "192.0.2.5:3010", allow)).isFalse();
        assertThat(OriginCheckFilter.acceptable(null, "http://user@192.0.2.5:3010/", "192.0.2.5:3010", allow)).isFalse();
        // An Origin header wins over a Referer.
        assertThat(OriginCheckFilter.acceptable("https://evil.example", "http://192.0.2.5:3010/", "192.0.2.5:3010", allow)).isFalse();
    }

    @Test
    void scriptsWithNeitherHeaderAreLeftToTheTokenAndLogin() {
        assertThat(OriginCheckFilter.acceptable(null, null, "192.0.2.5:3010", allow)).isTrue();
    }

    @Test
    void refererOrigin() {
        assertThat(OriginCheck.originOfReferer("https://pi.example-tailnet.ts.net/path?q=1")).isEqualTo("https://pi.example-tailnet.ts.net");
        assertThat(OriginCheck.originOfReferer("http://[::1]:3010/")).isEqualTo("http://[::1]:3010");
        assertThat(OriginCheck.originOfReferer("ftp://x/")).isNull();
    }
}
