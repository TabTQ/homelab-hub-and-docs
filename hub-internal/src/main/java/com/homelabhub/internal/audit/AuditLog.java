package com.homelabhub.internal.audit;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

/**
 * Record of power actions and sign-ins (plan 6.2). A failing audit write must never block or fail the action. The legacy
 * routes can be called by anyone allowed on the network, so the table keeps only the newest {@value #KEEP} rows
 * (suggestion 1, as DockerAudit does) and every value is cleaned of control characters before it is stored or logged, so a
 * crafted target cannot forge log lines.
 */
@Service
public class AuditLog {

    private static final Logger log = LoggerFactory.getLogger(AuditLog.class);
    private static final int MAX_FIELD = 500;
    static final int KEEP = 50_000;

    private final JdbcClient jdbc;
    private final int keep;

    @Autowired
    public AuditLog(JdbcClient jdbc) {
        this(jdbc, KEEP);
    }

    AuditLog(JdbcClient jdbc, int keep) {
        this.jdbc = jdbc;
        this.keep = keep;
    }

    public enum Source { ui, legacy }

    public enum Result { ok, failed, denied, timeout }

    public void record(Source source, String actionId, String target, Result result, String detail, String clientIp, String userAgent) {
        String a = clip(actionId);
        String t = clip(target);
        String ip = clip(clientIp);
        try {
            jdbc.sql("INSERT INTO audit_log (source, action_id, target, result, detail, client_ip, user_agent) VALUES (?,?,?,?,?,?,?)")
                    .params(source.name(), a, t == null ? "" : t, result.name(), clip(detail), ip, clip(userAgent))
                    .update();
            jdbc.sql("DELETE FROM audit_log WHERE id <= (SELECT MAX(id) FROM audit_log) - ?").param(keep).update();
        } catch (RuntimeException e) {
            log.warn("Audit write failed for {} {} ({}): {}", source, a, t, clean(e.getMessage()));
        }
        log.info("audit source={} action={} target={} result={} ip={}", source, a, t, result, ip);
    }

    /** One line, no control characters (CR, LF, ESC, NUL, Unicode line separators, bidi overrides), at most MAX_FIELD. */
    static String clip(String s) {
        if (s == null) {
            return null;
        }
        String flat = clean(s);
        return flat.length() > MAX_FIELD ? flat.substring(0, MAX_FIELD) + "..." : flat;
    }

    public static String clean(String s) {
        if (s == null) {
            return null;
        }
        StringBuilder b = new StringBuilder(s.length());
        boolean lastSpace = false;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            boolean bad = Character.isISOControl(c) || c == '\u2028' || c == '\u2029' || Character.getType(c) == Character.FORMAT;
            if (bad) {
                if (!lastSpace) {
                    b.append(' ');
                    lastSpace = true;
                }
            } else {
                b.append(c);
                lastSpace = false;
            }
        }
        return b.toString();
    }
}
