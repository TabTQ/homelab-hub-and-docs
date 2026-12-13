package com.homelabhub.internal.alerts;

import com.homelabhub.internal.config.ConfigStore;
import com.homelabhub.internal.config.DashboardConfig;
import com.homelabhub.internal.config.DashboardConfig.Alerts;
import com.homelabhub.internal.config.SecretStore;
import com.homelabhub.internal.status.State;
import com.homelabhub.internal.status.StatusService.StatusChanged;
import jakarta.annotation.PreDestroy;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Service;

/**
 * Push alerts (alerts: in dashboard.yaml): when a status light has been DOWN for {@code after} seconds a message goes to
 * ntfy or a webhook, and when it comes back a recovery message follows. Alerts are per check, so an item and an action
 * that watch the same address send one message. Sending happens on its own thread and never slows a status round.
 */
@Service
public class AlertService {

    private static final Logger log = LoggerFactory.getLogger(AlertService.class);

    /** What was sent or is waiting, per check key. */
    private record Watch(String name, String detail, Instant downSince, ScheduledFuture<?> pending, boolean sent) {}

    /** One message, kept for the tests and the "last alerts" view. */
    public record Sent(String event, String name, String url, int status, Instant at) {}

    private final ConfigStore store;
    private final SecretStore secrets;
    private final Clock clock;
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "hub-alerts");
        t.setDaemon(true);
        return t;
    });
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5))
            .followRedirects(HttpClient.Redirect.NEVER).build();
    private final Map<String, Watch> watches = new ConcurrentHashMap<>();
    private final List<Sent> recent = new java.util.concurrent.CopyOnWriteArrayList<>();

    public AlertService(ConfigStore store, SecretStore secrets, Clock clock) {
        this.store = store;
        this.secrets = secrets;
        this.clock = clock;
    }

    @EventListener
    public void onChange(StatusChanged e) {
        if (e.previous() == null) {
            return; // the first reading after a start is not a change anyone needs to hear about
        }
        Alerts cfg = alertsConfig();
        if (cfg == null) {
            watches.clear();
            return;
        }
        if (e.state() == State.DOWN) {
            watches.computeIfAbsent(e.key(), k -> {
                String name = nameOf(config(), e.id());
                ScheduledFuture<?> f = timer.schedule(() -> fireDown(k), cfg.afterSeconds(), TimeUnit.SECONDS);
                return new Watch(name, e.detail(), e.at(), f, false);
            });
        } else if (e.state() == State.UP || e.state() == State.DEGRADED) {
            Watch w = watches.remove(e.key());
            if (w == null) {
                return;
            }
            w.pending().cancel(false);
            if (w.sent() && cfg.recovery()) {
                Duration down = Duration.between(w.downSince(), e.at());
                timer.execute(() -> send(cfg, "up", w.name(), w.name() + " is back up after " + human(down) + ".", down));
            }
        }
    }

    private void fireDown(String key) {
        Watch w = watches.get(key);
        Alerts cfg = alertsConfig();
        if (w == null || cfg == null) {
            return;
        }
        watches.put(key, new Watch(w.name(), w.detail(), w.downSince(), w.pending(), true));
        Duration down = Duration.between(w.downSince(), clock.instant());
        String why = w.detail() == null || w.detail().isBlank() ? "" : ": " + w.detail();
        send(cfg, "down", w.name(), w.name() + " is down" + why + (down.toSeconds() >= 5 ? " (for " + human(down) + ")." : "."), down);
    }

    private void send(Alerts cfg, String event, String name, String text, Duration down) {
        String url;
        try {
            url = secrets.resolve(cfg.url());
        } catch (SecretStore.MissingSecretException ex) {
            log.warn("Alert not sent: secret {} is not set.", ex.secretName());
            return;
        }
        try {
            HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(10));
            if (cfg.format().equals("json")) {
                b.header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(json(event, name, text, down)));
            } else {
                boolean isDown = event.equals("down");
                b.header("Title", clean("Homelab: " + name + (isDown ? " down" : " recovered")))
                        .header("Priority", isDown ? "high" : "default")
                        .header("Tags", isDown ? "rotating_light" : "white_check_mark")
                        .POST(HttpRequest.BodyPublishers.ofString(text, StandardCharsets.UTF_8));
            }
            HttpResponse<Void> r = http.send(b.build(), HttpResponse.BodyHandlers.discarding());
            remember(new Sent(event, name, redact(url), r.statusCode(), clock.instant()));
            if (r.statusCode() >= 300) {
                log.warn("Alert to {} answered HTTP {}.", redact(url), r.statusCode());
            }
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
        } catch (Exception ex) {
            remember(new Sent(event, name, redact(url), 0, clock.instant()));
            log.warn("Alert to {} failed: {}", redact(url), ex.toString());
        }
    }

    /** The last 20 messages, newest last (never with the full address: a topic or webhook path is a secret). */
    public List<Sent> recent() {
        return List.copyOf(recent);
    }

    private void remember(Sent s) {
        recent.add(s);
        while (recent.size() > 20) {
            recent.remove(0);
        }
    }

    private DashboardConfig config() {
        return store.state().config();
    }

    private Alerts alertsConfig() {
        DashboardConfig c = config();
        return c == null ? null : c.alerts();
    }

    /** The name a person knows: the item's name, or the action's label. */
    static String nameOf(DashboardConfig c, String id) {
        if (c == null) {
            return id;
        }
        if (id.startsWith("action:")) {
            String aid = id.substring(7);
            return c.actions().stream().filter(a -> a.id().equals(aid)).map(DashboardConfig.ActionSpec::label).findFirst().orElse(aid);
        }
        String iid = id.startsWith("item:") ? id.substring(5) : id;
        String found = find(c.groups(), iid);
        return found == null ? iid : found;
    }

    private static String find(List<? extends DashboardConfig.Entry> entries, String id) {
        for (DashboardConfig.Entry e : entries) {
            if (e instanceof DashboardConfig.Item it && it.id().equals(id)) {
                return it.name();
            }
            if (e instanceof DashboardConfig.Group g) {
                String f = find(g.entries(), id);
                if (f != null) {
                    return f;
                }
            }
        }
        return null;
    }

    static String json(String event, String name, String text, Duration down) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("event", event);
        m.put("name", name);
        m.put("message", text);
        m.put("downSeconds", down.toSeconds());
        StringBuilder sb = new StringBuilder("{");
        m.forEach((k, v) -> {
            if (sb.length() > 1) {
                sb.append(',');
            }
            sb.append('"').append(k).append("\":");
            sb.append(v instanceof Number ? v.toString() : '"' + escape(v.toString()) + '"');
        });
        return sb.append('}').toString();
    }

    private static String escape(String s) {
        StringBuilder b = new StringBuilder();
        for (char ch : s.toCharArray()) {
            switch (ch) {
                case '"' -> b.append("\\\"");
                case '\\' -> b.append("\\\\");
                default -> {
                    if (ch < 0x20) {
                        b.append(String.format("\\u%04x", (int) ch));
                    } else {
                        b.append(ch);
                    }
                }
            }
        }
        return b.toString();
    }

    /** Header values may not hold control characters, and ntfy's headers are ASCII: anything else becomes '?'. */
    static String clean(String s) {
        return s.chars().map(c -> c < 0x20 || c > 0x7E ? '?' : c)
                .collect(StringBuilder::new, StringBuilder::appendCodePoint, StringBuilder::append).toString();
    }

    /** Scheme and host only, for logs. */
    static String redact(String url) {
        try {
            URI u = URI.create(url);
            return u.getScheme() + "://" + u.getHost() + "/…";
        } catch (IllegalArgumentException e) {
            return "(invalid address)";
        }
    }

    static String human(Duration d) {
        long s = Math.max(0, d.toSeconds());
        if (s < 90) {
            return s + " s";
        }
        long m = Math.round(s / 60.0);
        return m < 90 ? m + " min" : (m / 60) + " h " + (m % 60) + " min";
    }

    /** Sends one test message now, so the address can be checked from the Config page. */
    public Sent test() {
        Alerts cfg = alertsConfig();
        if (cfg == null) {
            return null;
        }
        send(cfg, "test", "Homelab Hub", "Test alert from Homelab Hub. If you can read this, alerts work.", Duration.ZERO);
        return recent.isEmpty() ? null : recent.get(recent.size() - 1);
    }

    @PreDestroy
    void stop() {
        timer.shutdownNow();
    }
}
