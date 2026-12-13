package com.homelabhub.internal.status;

import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter.SseEventBuilder;

/**
 * Fan-out of status changes to the browsers that have the dashboard open (one-way, so SSE, not WebSocket).
 *
 * <p>The poller never writes to a socket itself: each browser has its own small queue, drained by a virtual thread, so one
 * slow or stalled browser cannot hold up the others or the status rounds. A browser whose write has been stuck for longer
 * than {@link #SEND_TIMEOUT}, or whose queue overflows, is dropped (its EventSource reconnects). At most
 * {@link #MAX_SUBSCRIBERS} streams in total and {@link #MAX_PER_CLIENT} per login session (or per address without one).
 */
@Component
public class StatusStream {

    private static final Logger log = LoggerFactory.getLogger(StatusStream.class);
    static final int MAX_SUBSCRIBERS = 20;
    static final int MAX_PER_CLIENT = 4;
    static final int MAX_QUEUE = 100;
    static final Duration SEND_TIMEOUT = Duration.ofSeconds(10);

    private final List<Subscriber> subscribers = new CopyOnWriteArrayList<>();
    private final ExecutorService senders = Executors.newThreadPerTaskExecutor(Thread.ofVirtual().name("sse-send-", 0).factory());
    private final Duration sendTimeout;

    public StatusStream() {
        this(SEND_TIMEOUT);
    }

    StatusStream(Duration sendTimeout) {
        this.sendTimeout = sendTimeout;
    }

    final class Subscriber {
        final SseEmitter emitter;
        final String client;
        final ArrayDeque<Supplier<SseEventBuilder>> queue = new ArrayDeque<>();
        final AtomicBoolean draining = new AtomicBoolean();
        volatile long sendingSince; // System.nanoTime() of the write in progress, 0 when idle

        Subscriber(SseEmitter emitter, String client) {
            this.emitter = emitter;
            this.client = client;
        }

        void offer(Supplier<SseEventBuilder> event) {
            synchronized (queue) {
                if (queue.size() >= MAX_QUEUE) {
                    queue.clear();
                    drop(this, "queue full");
                    return;
                }
                queue.add(event);
            }
            if (draining.compareAndSet(false, true)) {
                try {
                    senders.execute(this::drain);
                } catch (RejectedExecutionException e) {
                    draining.set(false); // shutting down
                }
            }
        }

        private void drain() {
            while (true) {
                Supplier<SseEventBuilder> next;
                synchronized (queue) {
                    next = queue.poll();
                    if (next == null) {
                        draining.set(false);
                        return;
                    }
                }
                sendingSince = System.nanoTime();
                try {
                    emitter.send(next.get());
                } catch (IOException | IllegalStateException ex) {
                    synchronized (queue) {
                        queue.clear();
                        draining.set(false);
                    }
                    drop(this, null);
                    return;
                } finally {
                    sendingSince = 0;
                }
            }
        }

        boolean stuck(long now) {
            long since = sendingSince;
            return since != 0 && now - since > sendTimeout.toNanos();
        }
    }

    /**
     * @param client the login session (or the address when there is none) the stream belongs to
     * @return null when too many browsers are already connected, in total or for this client
     */
    public SseEmitter subscribe(Object initialSnapshot, String client) {
        SseEmitter e = new SseEmitter(30 * 60 * 1000L);
        Subscriber s = register(e, client);
        if (s == null) {
            return null;
        }
        s.offer(() -> SseEmitter.event().name("snapshot").data(initialSnapshot, MediaType.APPLICATION_JSON));
        return e;
    }

    /** Adds an emitter under the caps; null when a cap is reached. Package-private so tests can register their own emitters. */
    synchronized Subscriber register(SseEmitter e, String client) {
        if (subscribers.size() >= MAX_SUBSCRIBERS || subscribers.stream().filter(s -> s.client.equals(client)).count() >= MAX_PER_CLIENT) {
            return null;
        }
        Subscriber s = new Subscriber(e, client);
        e.onCompletion(() -> subscribers.remove(s));
        e.onTimeout(() -> subscribers.remove(s));
        e.onError(t -> subscribers.remove(s));
        subscribers.add(s);
        return s;
    }

    public void broadcast(String event, Object data) {
        for (Subscriber s : subscribers) {
            s.offer(() -> SseEmitter.event().name(event).data(data, MediaType.APPLICATION_JSON));
        }
    }

    /** Every 20 s: a comment line keeps proxies from closing idle streams, finds closed tabs, and drops stuck ones. */
    void heartbeat() {
        long now = System.nanoTime();
        for (Subscriber s : subscribers) {
            if (s.stuck(now)) {
                drop(s, "a write was stuck for more than " + sendTimeout.toSeconds() + " s");
            } else {
                s.offer(() -> SseEmitter.event().comment("keep-alive"));
            }
        }
    }

    private void drop(Subscriber s, String why) {
        if (subscribers.remove(s) && why != null) {
            log.info("Dropped a status stream: {}", why);
        }
        try {
            s.emitter.complete();
        } catch (RuntimeException ignored) {
            // already closed
        }
    }

    public int subscribers() {
        return subscribers.size();
    }

    @PreDestroy
    void stop() {
        senders.shutdownNow();
    }
}
