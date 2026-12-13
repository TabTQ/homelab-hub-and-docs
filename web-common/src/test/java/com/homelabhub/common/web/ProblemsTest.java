package com.homelabhub.common.web;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import org.junit.jupiter.api.Test;

class ProblemsTest {

    @Test
    void keepsTheOldFieldsAndAddsTheProblemFields() {
        Map<String, Object> m = Problems.enrich(429, Map.of("error", "too_many_attempts", "message", "Wait.", "retryAfterSeconds", 30));
        assertThat(m).containsEntry("error", "too_many_attempts").containsEntry("message", "Wait.").containsEntry("retryAfterSeconds", 30)
                .containsEntry("type", "urn:homelab-hub:problem:too_many_attempts").containsEntry("title", "Too Many Requests")
                .containsEntry("status", 429).containsEntry("detail", "Wait.");
    }

    @Test
    void neverOverwritesAFieldTheBodyAlreadyHas() {
        Map<String, Object> m = Problems.enrich(409, Map.of("error", "version_conflict", "status", "running"));
        assertThat(m).containsEntry("status", "running").doesNotContainKey("detail");
        assertThat(Problems.enrich(400, Map.of("error", "A sentence, not a code.")).get("type")).isEqualTo("about:blank");
        assertThat(Problems.code(404)).isEqualTo("not_found");
    }
}
