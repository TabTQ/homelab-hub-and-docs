package com.homelabhub.internal.status;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.awaitility.Awaitility;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** The fan-out without HTTP: caps, and a stalled browser that must not hold up the others. */
class StatusStreamFanOutTest {

    private final StatusStream stream = new StatusStream(Duration.ofMillis(200));

    @AfterEach
    void stop() {
        stream.stop();
    }

    /** Records what it was asked to send. */
    static class Recording extends SseEmitter {
        final List<Object> sent = new CopyOnWriteArrayList<>();

        @Override
        public void send(SseEventBuilder builder) {
            sent.add(builder.build());
        }
    }

    /** A browser whose socket never drains: every write blocks until released. */
    static class Stalled extends SseEmitter {
        final CountDownLatch release = new CountDownLatch(1);
        final CountDownLatch entered = new CountDownLatch(1);

        @Override
        public void send(SseEventBuilder builder) throws IOException {
            entered.countDown();
            try {
                release.await(30, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            throw new IOException("broken pipe");
        }
    }

    @Test
    void capsInTotalAndPerClient() {
        for (int i = 0; i < StatusStream.MAX_PER_CLIENT; i++) {
            assertThat(stream.register(new Recording(), "a")).isNotNull();
        }
        assertThat(stream.register(new Recording(), "a")).as("one session").isNull();
        for (int i = StatusStream.MAX_PER_CLIENT; i < StatusStream.MAX_SUBSCRIBERS; i++) {
            assertThat(stream.register(new Recording(), "client-" + i)).isNotNull();
        }
        assertThat(stream.register(new Recording(), "someone-new")).as("in total").isNull();
        assertThat(stream.subscribers()).isEqualTo(StatusStream.MAX_SUBSCRIBERS);
    }

    @Test
    void aStalledBrowserDoesNotHoldUpTheOthersAndIsDropped() throws Exception {
        Stalled slow = new Stalled();
        Recording fast = new Recording();
        stream.register(slow, "slow");
        stream.register(fast, "fast");

        long t0 = System.nanoTime();
        stream.broadcast("status", "one");
        assertThat(slow.entered.await(5, TimeUnit.SECONDS)).isTrue();
        stream.broadcast("status", "two");
        assertThat(Duration.ofNanos(System.nanoTime() - t0)).as("broadcast never waits for a socket").isLessThan(Duration.ofSeconds(2));
        Awaitility.await().atMost(Duration.ofSeconds(5)).until(() -> fast.sent.size() == 2);

        Thread.sleep(300); // longer than the send timeout
        stream.heartbeat();
        assertThat(stream.subscribers()).isEqualTo(1);
        slow.release.countDown();
        Awaitility.await().atMost(Duration.ofSeconds(5)).until(() -> fast.sent.size() == 3); // the keep-alive
    }

    @Test
    void aBrowserThatNeverReadsIsDroppedWhenItsQueueOverflows() throws Exception {
        Stalled slow = new Stalled();
        stream.register(slow, "slow");
        stream.broadcast("status", 0);
        assertThat(slow.entered.await(5, TimeUnit.SECONDS)).isTrue();
        for (int i = 1; i <= StatusStream.MAX_QUEUE + 1; i++) {
            stream.broadcast("status", i);
        }
        assertThat(stream.subscribers()).isZero();
        slow.release.countDown();
    }
}
