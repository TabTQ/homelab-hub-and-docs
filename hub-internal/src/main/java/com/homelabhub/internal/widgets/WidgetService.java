package com.homelabhub.internal.widgets;

import com.homelabhub.internal.config.ConfigStore;
import com.homelabhub.internal.config.DashboardConfig;
import com.homelabhub.internal.config.DashboardConfig.*;
import com.homelabhub.internal.config.SecretStore;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * Fetches widget data on the server (credentials never reach the browser), caches it briefly so many open browsers do
 * not hammer the upstream, and serves the last good value marked "stale" when the upstream is down (plan 7.5).
 */
@Service
public class WidgetService {

    private static final Logger log = LoggerFactory.getLogger(WidgetService.class);
    private static final Duration MAX_STALE = Duration.ofMinutes(10);
    private static final Duration AIR_TTL = Duration.ofMinutes(10);

    private record Cached(Map<String, Object> data, Instant fetchedAt) {}

    private final ConfigStore store;
    private final SecretStore secrets;
    private final Map<String, WidgetFetcher> fetchers;
    private final HostMetrics metrics;
    private final Clock clock;
    private final Duration ttl;
    /**
     * Keys carry a hash of the widget's settings, so every config edit makes new ones: the maps are bounded (least recently
     * used goes first) instead of growing for as long as the hub runs.
     */
    static final int MAX_ENTRIES = 256;
    static final int MAX_CLIENTS = 64;

    private final Map<String, Cached> cache = bounded(MAX_ENTRIES);
    private final Map<String, java.util.concurrent.locks.ReentrantLock> locks = bounded(MAX_ENTRIES);
    private final Map<String, WidgetHttp> clients = bounded(MAX_CLIENTS);

    static <K, V> Map<K, V> bounded(int max) {
        return java.util.Collections.synchronizedMap(new LinkedHashMap<K, V>(16, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<K, V> eldest) {
                return size() > max;
            }
        });
    }

    /** For tests: how many entries each map holds. */
    int[] sizes() {
        return new int[] {cache.size(), locks.size(), clients.size()};
    }

    private final io.micrometer.core.instrument.MeterRegistry meters;

    public WidgetService(ConfigStore store, SecretStore secrets, List<WidgetFetcher> fetchers, HostMetrics metrics, Clock clock,
                         @Value("${hub.widgets.cache-seconds:15}") int cacheSeconds, io.micrometer.core.instrument.MeterRegistry meters) {
        this.meters = meters;
        this.store = store;
        this.secrets = secrets;
        this.fetchers = fetchers.stream().collect(Collectors.toMap(WidgetFetcher::type, Function.identity()));
        this.metrics = metrics;
        this.clock = clock;
        this.ttl = Duration.ofSeconds(cacheSeconds);
    }

    /** @return empty when there is no such item or it has no widget */
    public Optional<Map<String, Object>> forItem(String itemId) {
        Optional<WidgetSpec> spec = find(store.state().config().groups(), itemId);
        if (spec.isEmpty()) {
            return Optional.empty();
        }
        WidgetSpec s = spec.get();
        WidgetFetcher f = fetchers.get(s.type());
        if (f == null) {
            return Optional.of(error(s.type(), WidgetException.Code.NOT_CONFIGURED, "This widget type is not supported"));
        }
        return Optional.of(cached("item:" + itemId + "|" + s.hashCode(), s.type(), () -> f.fetch(s, secrets, http(s))));
    }

    /** resources widget. Other info widgets (search) carry no server data. */
    public Optional<Map<String, Object>> forInfo(String type) {
        if (!type.equals("resources")) {
            return Optional.empty();
        }
        Optional<InfoWidget> w = store.state().config().widgets().stream().filter(x -> x.type().equals("resources")).findFirst();
        if (w.isEmpty()) {
            return Optional.empty();
        }
        Map<String, String> o = w.get().options();
        Set<String> wanted = new HashSet<>();
        for (String k : List.of("cpu", "memory", "cputemp", "uptime", "network")) {
            if ("true".equals(o.get(k))) {
                wanted.add(k);
            }
        }
        if (o.containsKey("disk") && !o.get("disk").isEmpty()) {
            wanted.add("disk");
        }
        return Optional.of(cached("info:resources|" + o.hashCode(), "resources", () -> metrics.read(wanted, o.get("disk"), o.get("units"))));
    }

    private WidgetHttp http(WidgetSpec s) {
        String key = s.url() + "|" + s.tls() + "|" + s.fingerprint();
        return clients.computeIfAbsent(key, k -> new WidgetHttp(s, Duration.ofSeconds(3), Duration.ofSeconds(8)));
    }

    /** Outdoor air changes hourly and Open-Meteo is a free public service: ask it at most every 10 minutes. */
    private Duration ttlFor(String type) {
        return type.equals("airquality") && ttl.compareTo(AIR_TTL) < 0 ? AIR_TTL : ttl;
    }

    private static Duration staleFor(String type) {
        return type.equals("airquality") ? Duration.ofHours(2) : MAX_STALE;
    }

    private Map<String, Object> cached(String key, String type, java.util.function.Supplier<Map<String, Object>> fetch) {
        // Single flight: concurrent browsers share one upstream call. A ReentrantLock, not synchronized: requests run on
        // virtual threads, and a monitor held across network I/O would pin their carrier threads (Java 21).
        java.util.concurrent.locks.ReentrantLock lock = locks.computeIfAbsent(key, k -> new java.util.concurrent.locks.ReentrantLock());
        lock.lock();
        try {
            Instant now = clock.instant();
            Cached c = cache.get(key);
            if (c != null && Duration.between(c.fetchedAt(), now).compareTo(ttlFor(type)) < 0) {
                return response("ok", type, c, null);
            }
            try {
                Map<String, Object> data = timed(type, fetch);
                Cached fresh = new Cached(data, now);
                cache.put(key, fresh);
                return response("ok", type, fresh, null);
            } catch (WidgetException e) {
                return failure(key, type, c, now, e.code(), e.getMessage());
            } catch (RuntimeException e) {
                log.warn("Widget {} failed unexpectedly: {}", type, e.toString());
                return failure(key, type, c, now, WidgetException.Code.BAD_RESPONSE, "The widget could not be read");
            }
        } finally {
            lock.unlock();
        }
    }

    /** Upstream latency of widget fetches, by widget type and outcome. */
    private Map<String, Object> timed(String type, java.util.function.Supplier<Map<String, Object>> fetch) {
        long start = System.nanoTime();
        String outcome = "error";
        try {
            Map<String, Object> data = fetch.get();
            outcome = "ok";
            return data;
        } finally {
            meters.timer("homelab.upstream.latency", "source", "widget", "kind", type, "outcome", outcome)
                    .record(System.nanoTime() - start, java.util.concurrent.TimeUnit.NANOSECONDS);
        }
    }

    private Map<String, Object> failure(String key, String type, Cached last, Instant now, WidgetException.Code code, String message) {
        if (last != null && Duration.between(last.fetchedAt(), now).compareTo(staleFor(type)) < 0) {
            return response("stale", type, last, Map.of("code", code.name().toLowerCase(), "message", message));
        }
        cache.remove(key);
        return error(type, code, message);
    }

    private Map<String, Object> response(String state, String type, Cached c, Map<String, String> error) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("state", state);
        m.put("type", type);
        m.put("data", c.data());
        m.put("fetchedAt", c.fetchedAt().toString());
        if (error != null) {
            m.put("error", error);
        }
        return m;
    }

    private Map<String, Object> error(String type, WidgetException.Code code, String message) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("state", "error");
        m.put("type", type);
        m.put("data", null);
        m.put("error", Map.of("code", code.name().toLowerCase(), "message", message));
        return m;
    }

    private static Optional<WidgetSpec> find(List<Group> groups, String itemId) {
        for (Group g : groups) {
            Optional<WidgetSpec> r = find(g.entries(), itemId);
            if (r.isPresent()) {
                return r;
            }
        }
        return Optional.empty();
    }

    private static Optional<WidgetSpec> find(java.util.Collection<DashboardConfig.Entry> entries, String itemId) {
        for (DashboardConfig.Entry e : entries) {
            if (e instanceof Item it && it.id().equals(itemId)) {
                return Optional.ofNullable(it.widget());
            }
            if (e instanceof Group g) {
                Optional<WidgetSpec> r = find(g.entries(), itemId);
                if (r.isPresent()) {
                    return r;
                }
            }
        }
        return Optional.empty();
    }
}
