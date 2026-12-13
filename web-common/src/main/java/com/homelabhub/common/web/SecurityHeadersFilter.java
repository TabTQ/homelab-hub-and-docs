package com.homelabhub.common.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Map;
import java.util.function.Predicate;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * The response headers of the two public apps (hub-public and docs-public), which have no Spring Security to set them:
 * {@code X-Content-Type-Options: nosniff}, {@code Referrer-Policy: no-referrer}, the app's extras, and the page policy
 * ({@code X-Frame-Options: DENY} plus the app's CSP) except on routes that send a policy of their own (two CSP headers
 * would both apply). HTML documents can be marked {@code Cache-Control: no-cache}.
 */
public class SecurityHeadersFilter extends OncePerRequestFilter {

    /**
     * @param pageCsp  the Content-Security-Policy of the app's pages
     * @param extra    further headers set on every response
     * @param ownCsp   paths that set their own CSP and framing rules
     * @param noCache  paths answered with {@code Cache-Control: no-cache} (HTML documents that must not be kept stale)
     */
    public record Policy(String pageCsp, Map<String, String> extra, Predicate<String> ownCsp, Predicate<String> noCache) {}

    private final Policy policy;

    public SecurityHeadersFilter(Policy policy) {
        this.policy = policy;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        policy.extra().forEach(response::setHeader);
        response.setHeader("Referrer-Policy", "no-referrer");
        response.setHeader("X-Content-Type-Options", "nosniff");
        String uri = request.getRequestURI();
        if (!policy.ownCsp().test(uri)) {
            response.setHeader("X-Frame-Options", "DENY");
            response.setHeader("Content-Security-Policy", policy.pageCsp());
        }
        if (policy.noCache().test(uri)) {
            response.setHeader("Cache-Control", "no-cache");
        }
        chain.doFilter(request, response);
    }
}
