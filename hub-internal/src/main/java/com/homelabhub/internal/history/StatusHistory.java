package com.homelabhub.internal.history;

import com.homelabhub.internal.status.State;
import com.homelabhub.internal.status.StatusService.StatusChanged;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

/**
 * Uptime history (new in v2). Writes a row only when a check changes state, and answers "how much of the last N hours
 * was this up" from those rows: UP and DEGRADED count as up, DOWN as down, UNKNOWN (never checked, or the check itself
 * failed) counts as neither, so a hub restart does not look like an outage.
 */
@Service
public class StatusHistory {

    private static final Logger log = LoggerFactory.getLogger(StatusHistory.class);
    static final int MAX_SEGMENTS = 300;

    public record Segment(String state, long fromMs, long toMs) {}

    public record Summary(Double uptimePercent, long upMs, long downMs, int incidents, List<Segment> segments) {}

    private final JdbcClient jdbc;
    private final Clock clock;
    private final com.homelabhub.internal.status.StatusService status;
    private final Duration retention;
    private final Map<String, State> last = new ConcurrentHashMap<>();
    private volatile long lastPrune;

    public StatusHistory(JdbcClient jdbc, Clock clock, com.homelabhub.internal.status.StatusService status,
                         @Value("${hub.history.retention-days:30}") int retentionDays) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.status = status;
        this.retention = Duration.ofDays(Math.max(1, retentionDays));
    }

    @EventListener
    public void onChange(StatusChanged e) {
        if (e.key() == null || e.state() == last.get(e.key())) {
            return; // several items can share one check: one row per change of the check
        }
        try {
            State stored = jdbc.sql("SELECT state FROM status_event WHERE check_key = ? ORDER BY at_ms DESC, id DESC LIMIT 1")
                    .param(e.key()).query(String.class).optional().map(State::valueOf).orElse(null);
            last.put(e.key(), e.state());
            if (stored == e.state()) {
                return; // e.g. the first reading after a restart is the same as before it
            }
            jdbc.sql("INSERT INTO status_event (check_key, state, at_ms, detail) VALUES (?,?,?,?)")
                    .params(e.key(), e.state().name(), e.at().toEpochMilli(), clip(e.detail())).update();
            prune();
        } catch (RuntimeException ex) {
            log.warn("Could not record a status change: {}", ex.getMessage());
        }
    }

    /**
     * The first status round can finish while the app is still starting, before this listener is registered, and that
     * first reading would be lost. Once the app is ready, record whatever the lights show now (repeats are skipped).
     */
    @EventListener(org.springframework.boot.context.event.ApplicationReadyEvent.class)
    public void catchUp() {
        for (String id : status.ids()) {
            Map<String, Object> v = status.viewOf(id);
            if (v == null || v.get("state") == null || "unknown".equals(v.get("state"))) {
                continue;
            }
            Instant at = v.get("since") instanceof String s ? Instant.parse(s) : clock.instant();
            onChange(new StatusChanged(id, status.keyOf(id), null, State.valueOf(v.get("state").toString().toUpperCase()),
                    (String) v.get("detail"), at));
        }
    }

    private void prune() {
        long now = clock.millis();
        if (now - lastPrune < Duration.ofHours(1).toMillis()) {
            return;
        }
        lastPrune = now;
        jdbc.sql("DELETE FROM status_event WHERE at_ms < ?").param(now - retention.toMillis()).update();
    }

    /** One summary per check key over the last {@code window}, ending now. */
    public Map<String, Summary> summaries(List<String> keys, Duration window) {
        long to = clock.millis(), from = to - window.toMillis();
        Map<String, Summary> out = new LinkedHashMap<>();
        for (String key : keys) {
            if (key != null && !out.containsKey(key)) {
                out.put(key, summary(key, from, to));
            }
        }
        return out;
    }

    Summary summary(String key, long from, long to) {
        String before = jdbc.sql("SELECT state FROM status_event WHERE check_key = ? AND at_ms < ? ORDER BY at_ms DESC, id DESC LIMIT 1")
                .params(key, from).query(String.class).optional().orElse("UNKNOWN");
        List<Map<String, Object>> rows = jdbc.sql("SELECT state, at_ms FROM status_event WHERE check_key = ? AND at_ms >= ? AND at_ms <= ? ORDER BY at_ms, id")
                .params(key, from, to).query().listOfRows();
        return compute(before, rows.stream().map(r -> new Object[] {String.valueOf(r.get("state")), ((Number) r.get("at_ms")).longValue()}).toList(), from, to);
    }

    /** Pure: {@code changes} are {state, atMs} in time order, {@code initial} the state at {@code from}. */
    static Summary compute(String initial, List<Object[]> changes, long from, long to) {
        List<Segment> segs = new ArrayList<>();
        String state = initial;
        long start = from, up = 0, down = 0;
        int incidents = 0;
        for (Object[] c : changes) {
            long at = Math.max(from, Math.min(to, (Long) c[1]));
            String next = (String) c[0];
            if (next.equals(state)) {
                continue;
            }
            if (at > start) {
                segs.add(new Segment(state, start, at));
            }
            long d = at - start;
            if (isUp(state)) up += d; else if (state.equals("DOWN")) down += d;
            if (next.equals("DOWN")) incidents++;
            state = next;
            start = at;
        }
        if (to > start) {
            segs.add(new Segment(state, start, to));
            long d = to - start;
            if (isUp(state)) up += d; else if (state.equals("DOWN")) down += d;
        }
        Double pct = up + down == 0 ? null : Math.round(1000.0 * up / (up + down)) / 10.0;
        return new Summary(pct, up, down, incidents, segs.size() > MAX_SEGMENTS ? segs.subList(segs.size() - MAX_SEGMENTS, segs.size()) : segs);
    }

    private static boolean isUp(String s) {
        return s.equals("UP") || s.equals("DEGRADED");
    }

    private static String clip(String s) {
        return s == null ? null : (s.length() > 200 ? s.substring(0, 200) : s).replaceAll("[\\r\\n]+", " ");
    }

    /** The clock the history uses (the API reports its window with it). */
    Instant now() {
        return clock.instant();
    }
}
