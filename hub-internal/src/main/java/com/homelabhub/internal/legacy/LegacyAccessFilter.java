package com.homelabhub.internal.legacy;

import com.homelabhub.auth.IpRanges;
import com.homelabhub.internal.audit.AuditLog;
import com.homelabhub.internal.config.SecretStore;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.List;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Who may call the open wol-server routes (/wake, /toggle, /node), suggestion 1. A caller gets through with EITHER
 * <ul>
 *   <li>the key: {@code Authorization: Bearer <LEGACY_API_KEY>}, the secret from secrets.env (or HUB_SECRET_LEGACY_API_KEY),
 *       compared in constant time; or</li>
 *   <li>an address inside HUB_LEGACY_ALLOWED_NETWORKS (for callers that cannot send a header).</li>
 * </ul>
 * With neither configured the routes keep working, so existing setups do not break on upgrade, but only for callers on a
 * private, loopback, link-local or Tailscale (100.64.0.0/10) address, never for one arriving from a public address (a
 * forwarded port, a tunnel), and a loud warning is logged at startup. That is the safest default that cannot break a LAN
 * caller silently: every existing caller is on the LAN or Tailscale by design (D15), and nothing on the internet ever was.
 * The real fix is to set the key.
 */
@Component
public class LegacyAccessFilter extends OncePerRequestFilter implements InitializingBean {

    private static final Logger log = LoggerFactory.getLogger(LegacyAccessFilter.class);
    static final String KEY_SECRET = "LEGACY_API_KEY";
    static final int MIN_KEY_LENGTH = 32;

    /** Loopback, RFC 1918, CGNAT (Tailscale), link-local and unique-local IPv6. */
    static final IpRanges PRIVATE = IpRanges.parse(List.of("127.0.0.0/8", "::1", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16",
            "100.64.0.0/10", "169.254.0.0/16", "fc00::/7", "fe80::/10"), "private ranges");

    private final LegacyProperties props;
    private final SecretStore secrets;
    private final AuditLog audit;
    private final IpRanges allowed;

    public LegacyAccessFilter(LegacyProperties props, SecretStore secrets, AuditLog audit) {
        this.props = props;
        this.secrets = secrets;
        this.audit = audit;
        this.allowed = IpRanges.parse(props.allowedNetworks(), "hub.legacy.allowed-networks (HUB_LEGACY_ALLOWED_NETWORKS)");
    }

    @Override
    public void afterPropertiesSet() {
        if (!props.enabled()) {
            return;
        }
        Optional<String> key = secrets.get(KEY_SECRET);
        if (key.isEmpty() && allowed.isEmpty()) {
            log.warn("""

                    ************************************************************************************************
                    *  The legacy power routes (/wake, /toggle, /node) have NO KEY. Any device on your network can  *
                    *  shut down Proxmox with one curl. Add LEGACY_API_KEY=<openssl rand -hex 32> to secrets.env    *
                    *  and send it as 'Authorization: Bearer <key>', and/or list your callers' addresses in         *
                    *  HUB_LEGACY_ALLOWED_NETWORKS. Until then only private and Tailscale addresses are let in.     *
                    ************************************************************************************************""");
        } else {
            key.filter(k -> k.length() < MIN_KEY_LENGTH).ifPresent(k -> log.warn("LEGACY_API_KEY is shorter than {} characters. "
                    + "Use a random one: openssl rand -hex 32", MIN_KEY_LENGTH));
            log.info("Legacy power routes: key {}, allowed networks {}", key.isPresent() ? "set" : "not set",
                    allowed.isEmpty() ? "none" : props.allowedNetworks());
        }
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !props.enabled() || !CrossSiteGuardFilter.isLegacyPath(request.getRequestURI());
    }

    enum Verdict { KEY, NETWORK, OPEN_PRIVATE, NO_KEY, WRONG_KEY, ADDRESS }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        Verdict v = decide(bearer(request.getHeader("Authorization")), request.getRemoteAddr(), secrets.get(KEY_SECRET).orElse(null));
        switch (v) {
            case KEY, NETWORK, OPEN_PRIVATE -> chain.doFilter(request, response);
            default -> {
                audit.record(AuditLog.Source.legacy, "legacy-denied", request.getMethod() + " " + request.getRequestURI(),
                        AuditLog.Result.denied, switch (v) {
                            case WRONG_KEY -> "wrong key";
                            case NO_KEY -> "no key";
                            default -> "address not allowed";
                        }, request.getRemoteAddr(), request.getHeader("User-Agent"));
                boolean keyed = v != Verdict.ADDRESS;
                response.setStatus(keyed ? HttpServletResponse.SC_UNAUTHORIZED : HttpServletResponse.SC_FORBIDDEN);
                if (keyed) {
                    response.setHeader("WWW-Authenticate", "Bearer realm=\"homelab-hub legacy\"");
                }
                response.setContentType("application/json");
                String body = keyed
                        ? "{\"error\":\"Unauthorized\",\"message\":\"Send the legacy API key as 'Authorization: Bearer <key>'\",\"details\":null}"
                        : "{\"error\":\"Forbidden\",\"message\":\"This address may not use the legacy routes\",\"details\":null}";
                response.getOutputStream().write(body.getBytes(StandardCharsets.UTF_8));
            }
        }
    }

    Verdict decide(String bearer, String ip, String key) {
        boolean keySet = key != null && !key.isEmpty();
        if (keySet && bearer != null) {
            return constantTimeEquals(bearer, key) ? Verdict.KEY : Verdict.WRONG_KEY;
        }
        if (allowed.contains(ip)) {
            return Verdict.NETWORK;
        }
        if (!keySet && allowed.isEmpty()) {
            return PRIVATE.contains(ip) ? Verdict.OPEN_PRIVATE : Verdict.ADDRESS;
        }
        return keySet ? Verdict.NO_KEY : Verdict.ADDRESS;
    }

    static String bearer(String header) {
        if (header == null) {
            return null;
        }
        String h = header.strip();
        if (h.length() < 7 || !h.regionMatches(true, 0, "Bearer ", 0, 7)) {
            return null;
        }
        String token = h.substring(7).strip();
        return token.isEmpty() ? null : token;
    }

    /** Hashing both sides first makes the comparison time independent of where they differ and of the key's length. */
    static boolean constantTimeEquals(String given, String expected) {
        try {
            MessageDigest sha = MessageDigest.getInstance("SHA-256");
            byte[] a = sha.digest(given.getBytes(StandardCharsets.UTF_8));
            byte[] b = sha.digest(expected.getBytes(StandardCharsets.UTF_8));
            return MessageDigest.isEqual(a, b);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
