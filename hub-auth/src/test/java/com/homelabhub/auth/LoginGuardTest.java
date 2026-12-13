package com.homelabhub.auth;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

/** Suggestion 4: the attempt is counted before bcrypt, refunded on success, and at most two hashes run at once. */
class LoginGuardTest {

    private final Clock clock = Clock.fixed(Instant.parse("2026-12-13T10:00:00Z"), ZoneOffset.UTC);

    @Test
    void aBurstOfParallelGuessesGetsNoMoreThanTheLimit() throws Exception {
        LoginRateLimiter limiter = new LoginRateLimiter(clock);
        int threads = 64;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch go = new CountDownLatch(1);
        AtomicInteger allowed = new AtomicInteger();
        List<Future<?>> fs = new ArrayList<>();
        for (int i = 0; i < threads; i++) {
            fs.add(pool.submit(() -> {
                go.await();
                if (limiter.reserve("192.0.2.7").decision().allowed()) {
                    allowed.incrementAndGet();
                }
                return null;
            }));
        }
        go.countDown();
        for (Future<?> f : fs) {
            f.get();
        }
        pool.shutdown();
        assertThat(allowed.get()).as("check-then-hash would let all 64 through").isEqualTo(5);
    }

    @Test
    void aRightPasswordIsRefundedAndDoesNotCountGlobally() {
        LoginRateLimiter limiter = new LoginRateLimiter(clock, 5, Duration.ofMinutes(15), Duration.ofSeconds(30),
                Duration.ofMinutes(15), 3, Duration.ofMinutes(10));
        for (int i = 0; i < 10; i++) {
            LoginRateLimiter.Attempt a = limiter.reserve("client-" + i);
            assertThat(a.decision().allowed()).as("attempt %d", i).isTrue();
            limiter.succeeded(a.reservation());
        }
        assertThat(limiter.trackedKeys()).isZero();
        // Three real failures still trip the global cap.
        for (int i = 0; i < 3; i++) {
            limiter.reserve("bad-" + i);
        }
        assertThat(limiter.check("someone-else").allowed()).isFalse();
    }

    @Test
    void cancelUndoesOnlyThatAttempt() {
        LoginRateLimiter limiter = new LoginRateLimiter(clock);
        for (int i = 0; i < 4; i++) {
            limiter.reserve("192.0.2.9");
        }
        LoginRateLimiter.Attempt fifth = limiter.reserve("192.0.2.9");
        assertThat(limiter.check("192.0.2.9").allowed()).isFalse();
        limiter.cancel(fifth.reservation());
        assertThat(limiter.check("192.0.2.9").allowed()).as("the four earlier failures stay").isTrue();
        assertThat(limiter.trackedKeys()).isEqualTo(1);
    }

    @Test
    void aThirdConcurrentHashIsTurnedAwayAndNotCounted() {
        LoginRateLimiter limiter = new LoginRateLimiter(clock);
        LoginGuard guard = new LoginGuard(limiter, new LoginGuard.BcryptSlots(2));
        LoginGuard.Ticket a = guard.enter("192.0.2.1");
        LoginGuard.Ticket b = guard.enter("192.0.2.2");
        LoginGuard.Ticket c = guard.enter("192.0.2.3");
        assertThat(a.allowed()).isTrue();
        assertThat(b.allowed()).isTrue();
        assertThat(c.status()).isEqualTo(LoginGuard.Status.BUSY);
        assertThat(c.retryAfterSeconds()).isEqualTo(1);
        a.close();
        a.close(); // closing twice must not free two slots
        LoginGuard.Ticket d = guard.enter("192.0.2.3");
        assertThat(d.allowed()).isTrue();
        assertThat(guard.enter("192.0.2.4").status()).isEqualTo(LoginGuard.Status.BUSY);
        b.close();
        d.close();
        // The busy answers were refunded: 192.0.2.3 has exactly one counted attempt (d), 192.0.2.4 none.
        for (int i = 0; i < 4; i++) {
            try (LoginGuard.Ticket t = guard.enter("192.0.2.3")) {
                assertThat(t.allowed()).isTrue();
            }
        }
        try (LoginGuard.Ticket t = guard.enter("192.0.2.3")) {
            assertThat(t.status()).isEqualTo(LoginGuard.Status.RATE_LIMITED);
            assertThat(t.retryAfterSeconds()).isPositive();
        }
    }

    @Test
    void successClearsTheClientsFailures() {
        LoginGuard guard = new LoginGuard(new LoginRateLimiter(clock), new LoginGuard.BcryptSlots(2));
        for (int i = 0; i < 4; i++) {
            guard.enter("192.0.2.5").close();
        }
        try (LoginGuard.Ticket t = guard.enter("192.0.2.5")) {
            t.succeeded();
        }
        for (int i = 0; i < 5; i++) {
            try (LoginGuard.Ticket t = guard.enter("192.0.2.5")) {
                assertThat(t.allowed()).isTrue();
            }
        }
    }
}
