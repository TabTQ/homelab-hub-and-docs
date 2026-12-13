package com.homelabhub.auth;

import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * What stands in front of every bcrypt comparison (suggestion 4): the attempt is counted against the rate limit first,
 * then one of a few bcrypt slots is taken. With every slot busy the caller answers 429 at once instead of queueing, so a
 * flood of parallel guesses cannot pin the Pi's CPU (bcrypt cost 12 takes about a quarter of a second there).
 *
 * <pre>
 * try (LoginGuard.Ticket t = guard.enter(ip)) {
 *     if (t.status() != Status.ALLOWED) return tooMany(t);
 *     if (encoder.matches(given, hash)) t.succeeded();   // anything else stays counted as a failure
 * }
 * </pre>
 */
public final class LoginGuard {

    /** Shared by every guard of one app: the limit is on CPU, not on one form. */
    public static final class BcryptSlots {
        public static final int DEFAULT = 2;
        private final Semaphore slots;

        public BcryptSlots(int permits) {
            if (permits <= 0) {
                throw new IllegalArgumentException("permits must be positive");
            }
            this.slots = new Semaphore(permits);
        }

        boolean tryAcquire() {
            return slots.tryAcquire();
        }

        void release() {
            slots.release();
        }

        public int available() {
            return slots.availablePermits();
        }
    }

    public enum Status { ALLOWED, RATE_LIMITED, BUSY }

    private final LoginRateLimiter limiter;
    private final BcryptSlots slots;

    public LoginGuard(LoginRateLimiter limiter, BcryptSlots slots) {
        this.limiter = limiter;
        this.slots = slots;
    }

    public LoginRateLimiter limiter() {
        return limiter;
    }

    public Ticket enter(String key) {
        LoginRateLimiter.Attempt a = limiter.reserve(key);
        if (!a.decision().allowed()) {
            long secs = Math.max(1, (a.decision().retryAfter().toMillis() + 999) / 1000);
            return new Ticket(Status.RATE_LIMITED, secs, null, false);
        }
        if (!slots.tryAcquire()) {
            limiter.cancel(a.reservation()); // no password was checked, so this was not a guess
            return new Ticket(Status.BUSY, 1, null, false);
        }
        return new Ticket(Status.ALLOWED, 0, a.reservation(), true);
    }

    public final class Ticket implements AutoCloseable {
        private final Status status;
        private final long retryAfterSeconds;
        private final LoginRateLimiter.Reservation reservation;
        private final AtomicBoolean holdsSlot;

        private Ticket(Status status, long retryAfterSeconds, LoginRateLimiter.Reservation reservation, boolean holdsSlot) {
            this.status = status;
            this.retryAfterSeconds = retryAfterSeconds;
            this.reservation = reservation;
            this.holdsSlot = new AtomicBoolean(holdsSlot);
        }

        public Status status() {
            return status;
        }

        public boolean allowed() {
            return status == Status.ALLOWED;
        }

        public long retryAfterSeconds() {
            return retryAfterSeconds;
        }

        /** The password was right: refund the reserved attempt and clear the client's failures. */
        public void succeeded() {
            limiter.succeeded(reservation);
        }

        @Override
        public void close() {
            if (holdsSlot.compareAndSet(true, false)) {
                slots.release();
            }
        }
    }
}
