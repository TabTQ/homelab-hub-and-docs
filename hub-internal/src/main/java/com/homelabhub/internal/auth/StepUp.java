package com.homelabhub.internal.auth;

import com.homelabhub.auth.AuthProperties;
import com.homelabhub.auth.LoginGuard;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

/**
 * The dashboard password asked again before something root-equivalent (decision D3): the Terminal and, since
 * suggestion 2, the Docker changes that can take over a host. Wrong passwords count against the admin login's own limit
 * (reserved before bcrypt, refunded when right) and share its bcrypt slots.
 */
@Component
public class StepUp {

    /** bcrypt only looks at 72 bytes; hashing huge inputs is a cheap way to burn CPU. Same limit as the login. */
    static final int MAX_PASSWORD_LENGTH = 200;

    public enum Outcome { OK, RATE_LIMITED, BUSY, WRONG_PASSWORD, NOT_CONFIGURED }

    public record Result(Outcome outcome, long retryAfterSeconds) {
        public boolean ok() {
            return outcome == Outcome.OK;
        }
    }

    private final LoginGuard guard;
    private final PasswordEncoder encoder;
    private final AuthProperties auth;

    public StepUp(LoginGuard guard, PasswordEncoder encoder, AuthProperties auth) {
        this.guard = guard;
        this.encoder = encoder;
        this.auth = auth;
    }

    /** @param clientIp the real client (request.getRemoteAddr(), already corrected for trusted proxies) */
    public Result check(String password, String clientIp) {
        if (!auth.auth().passwordConfigured()) {
            return new Result(Outcome.NOT_CONFIGURED, 0);
        }
        String given = password == null ? "" : password;
        try (LoginGuard.Ticket t = guard.enter(clientIp)) {
            if (!t.allowed()) {
                return new Result(t.status() == LoginGuard.Status.BUSY ? Outcome.BUSY : Outcome.RATE_LIMITED, t.retryAfterSeconds());
            }
            boolean tooLong = given.length() > MAX_PASSWORD_LENGTH;
            boolean matches = encoder.matches(tooLong ? "x" : given, auth.auth().passwordHash());
            if (!matches || tooLong || given.isEmpty()) {
                return new Result(Outcome.WRONG_PASSWORD, 0);
            }
            t.succeeded();
            return new Result(Outcome.OK, 0);
        }
    }
}
