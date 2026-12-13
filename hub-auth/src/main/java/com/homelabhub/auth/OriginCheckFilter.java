package com.homelabhub.auth;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Suggestion 3: every request that can change something (anything but GET, HEAD, OPTIONS, TRACE) must come from one of our
 * own pages. The CSRF cookie is readable by any page on the same host name (cookies are per host, not per port), so the
 * double-submit token alone does not stop a script in a neighbouring container; the Origin header does, because a page
 * cannot fake it. When a browser sent no Origin the Referer is checked instead.
 *
 * <p>A request with neither header did not come from a page script (browsers always send Origin on a cross-origin or
 * scripted write): curl, n8n and the legacy callers are let through, and the CSRF token and login still apply to them.
 * {@code Origin: null} (sandboxed frames, file: pages) is refused.
 */
public final class OriginCheckFilter extends OncePerRequestFilter {

    static final Set<String> SAFE = Set.of("GET", "HEAD", "OPTIONS", "TRACE");
    private static final byte[] REFUSAL = ("{\"error\":\"bad_origin\",\"message\":\"This request did not come from a page of this "
            + "dashboard. Open the dashboard by a name listed in the allowed hosts and try again.\"}").getBytes(StandardCharsets.UTF_8);

    private final HostAllowlist allowlist;

    public OriginCheckFilter(HostAllowlist allowlist) {
        this.allowlist = allowlist;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return SAFE.contains(request.getMethod());
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        if (!acceptable(request.getHeader("Origin"), request.getHeader("Referer"), request.getHeader("Host"), allowlist)) {
            response.setStatus(HttpServletResponse.SC_FORBIDDEN);
            response.setContentType("application/json");
            response.getOutputStream().write(REFUSAL);
            return;
        }
        chain.doFilter(request, response);
    }

    static boolean acceptable(String origin, String referer, String host, HostAllowlist allowlist) {
        if (origin != null) {
            return OriginCheck.allowed(origin, host, allowlist);
        }
        if (referer != null) {
            String fromReferer = OriginCheck.originOfReferer(referer);
            return fromReferer != null && OriginCheck.allowed(fromReferer, host, allowlist);
        }
        return true;
    }
}
