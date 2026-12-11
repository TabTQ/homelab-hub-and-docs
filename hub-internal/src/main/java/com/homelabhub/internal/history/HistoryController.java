package com.homelabhub.internal.history;

import com.homelabhub.internal.status.StatusService;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** GET /api/status/history?hours=24: uptime and a state timeline for every item/action that has a status light. */
@RestController
@RequestMapping("/api/status/history")
class HistoryController {

    private final StatusService status;
    private final StatusHistory history;

    HistoryController(StatusService status, StatusHistory history) {
        this.status = status;
        this.history = history;
    }

    @GetMapping
    ResponseEntity<Map<String, Object>> history(@RequestParam(defaultValue = "24") int hours) {
        if (hours < 1 || hours > 24 * 30) {
            return ResponseEntity.unprocessableEntity().body(Map.of("error", "invalid", "message", "hours must be from 1 to 720"));
        }
        List<String> ids = status.ids();
        Map<String, StatusHistory.Summary> byKey = history.summaries(ids.stream().map(status::keyOf).toList(), Duration.ofHours(hours));
        Map<String, Object> items = new LinkedHashMap<>();
        for (String id : ids) {
            StatusHistory.Summary s = byKey.get(status.keyOf(id));
            if (s != null) {
                items.put(id, s);
            }
        }
        Instant now = history.now();
        return ResponseEntity.ok(Map.of("hours", hours, "from", now.minus(Duration.ofHours(hours)).toString(), "to", now.toString(), "items", items));
    }
}
