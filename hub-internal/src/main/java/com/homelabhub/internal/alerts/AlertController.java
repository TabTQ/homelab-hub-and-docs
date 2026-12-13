package com.homelabhub.internal.alerts;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * GET /api/alerts: whether alerts are set up and the last messages sent (names only, never the address).
 * POST /api/admin/alerts/test: send one now. It sits under /api/admin so that it needs a login in every auth mode.
 */
@RestController
class AlertController {

    private final AlertService alerts;
    private final com.homelabhub.internal.config.ConfigStore store;

    AlertController(AlertService alerts, com.homelabhub.internal.config.ConfigStore store) {
        this.alerts = alerts;
        this.store = store;
    }

    @GetMapping("/api/alerts")
    Map<String, Object> state() {
        var cfg = store.state().config() == null ? null : store.state().config().alerts();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("configured", cfg != null);
        m.put("format", cfg == null ? null : cfg.format());
        m.put("afterSeconds", cfg == null ? null : cfg.afterSeconds());
        m.put("recovery", cfg == null ? null : cfg.recovery());
        m.put("recent", alerts.recent());
        return m;
    }

    @PostMapping("/api/admin/alerts/test")
    ResponseEntity<Map<String, Object>> test() {
        AlertService.Sent s = alerts.test();
        if (s == null) {
            return ResponseEntity.unprocessableEntity().body(Map.of("error", "NOT_CONFIGURED", "message", "Add an alerts: section to dashboard.yaml first."));
        }
        return ResponseEntity.ok(Map.of("ok", s.status() >= 200 && s.status() < 300, "status", s.status()));
    }
}
