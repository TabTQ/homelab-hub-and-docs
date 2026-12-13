package com.homelabhub.common.webapp;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import org.junit.jupiter.api.Test;

class BundlePolicyTest {

    @Test
    void onlyKnownCdnsAreAllowedAndTheSandboxAlwaysApplies() throws Exception {
        String csp = BundlePolicy.csp(new ObjectMapper().readTree("{\"cdns\":[\"jsdelivr\",\"evil.example\",\"jsdelivr\"]}"), "'self'");
        assertThat(csp).isEqualTo("sandbox allow-scripts; default-src 'self' https://cdn.jsdelivr.net data: blob: 'unsafe-inline' 'unsafe-eval'; "
                + "connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'none'");
        assertThat(BundlePolicy.csp((com.fasterxml.jackson.databind.JsonNode) null, "'none'"))
                .startsWith("sandbox allow-scripts; default-src 'self' data:").contains("frame-ancestors 'none'");
        assertThat(BundlePolicy.csp(List.of("unpkg"), "'self'")).contains("https://unpkg.com");
        assertThat(BundlePolicy.CDNS.keySet()).containsExactly("cdnjs", "jsdelivr", "unpkg");
    }

    @Test
    void theEmbedScriptIsServedAtOneFixedPath() {
        assertThat(HubEmbed.PATH).isEqualTo("_hub/hub-embed.js");
        assertThat(HubEmbed.SCRIPT).contains("hub:height").contains("hub:theme");
    }
}
