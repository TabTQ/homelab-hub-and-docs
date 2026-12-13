package com.homelabhub.auth;

import java.nio.charset.StandardCharsets;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.csrf.CsrfFilter;
import org.springframework.security.web.csrf.CsrfTokenRequestAttributeHandler;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter;
import org.springframework.security.web.util.matcher.AntPathRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;

/**
 * Builds the filter chain both apps use: session login, CSRF through the XSRF-TOKEN cookie, strict headers, JSON 401/403,
 * and the three auth modes. Each app passes its own CSP and, optionally, routes that stay open and CSRF-exempt.
 */
public final class AuthSecurity {

    private AuthSecurity() {}

    /**
     * @param csp           the Content-Security-Policy for every response of this chain
     * @param openRoutes    routes that need no login and no CSRF token (the hub's legacy wol-server routes); may be null
     * @param secureCookies marks the CSRF cookie Secure (the session cookie is set through server.servlet.session.cookie.secure)
     */
    public record Policy(String csp, RequestMatcher openRoutes, boolean secureCookies) {}

    public static HttpSecurity apply(HttpSecurity http, AuthProperties props, SecurityContextRepository repo, Policy policy) throws Exception {
        CookieCsrfTokenRepository csrfRepo = CookieCsrfTokenRepository.withHttpOnlyFalse();
        csrfRepo.setSecure(policy.secureCookies() ? Boolean.TRUE : null); // null = follow the request (Secure only when it arrived over https)
        CsrfTokenRequestAttributeHandler plain = new CsrfTokenRequestAttributeHandler();
        plain.setCsrfRequestAttributeName(null); // the SPA reads the cookie itself; no BREACH masking needed on same-origin JSON
        RequestMatcher open = policy.openRoutes();

        http
            .securityContext(c -> c.securityContextRepository(repo))
            .sessionManagement(s -> s.sessionFixation(f -> f.changeSessionId()))
            .csrf(csrf -> {
                csrf.csrfTokenRepository(csrfRepo).csrfTokenRequestHandler(plain);
                if (open != null) {
                    csrf.ignoringRequestMatchers(open, new AntPathRequestMatcher("/api/auth/login"));
                } else {
                    csrf.ignoringRequestMatchers(new AntPathRequestMatcher("/api/auth/login"));
                }
            })
            .addFilterAfter(new CsrfCookieFilter(), CsrfFilter.class)
            // Suggestion 3: writes must come from our own pages (Origin, else Referer), on top of the CSRF token.
            .addFilterBefore(new OriginCheckFilter(new HostAllowlist(props.security().allowedHosts())), CsrfFilter.class)
            .formLogin(AbstractHttpConfigurer::disable)
            .httpBasic(AbstractHttpConfigurer::disable)
            .logout(AbstractHttpConfigurer::disable) // /api/auth/logout is a plain endpoint
            .headers(h -> h
                    .frameOptions(f -> f.deny())
                    // same-origin rather than no-referrer: nothing leaks to other sites either way, but with no-referrer some
                    // browsers send "Origin: null" on same-origin writes, which the Origin check (rightly) refuses.
                    .referrerPolicy(r -> r.policy(ReferrerPolicyHeaderWriter.ReferrerPolicy.SAME_ORIGIN))
                    .contentTypeOptions(Customizer.withDefaults())
                    .contentSecurityPolicy(c -> c.policyDirectives(policy.csp()))
                    // v2: no page here needs a camera, microphone, location or payment, and no other site may hold a handle to our window.
                    .addHeaderWriter(new org.springframework.security.web.header.writers.StaticHeadersWriter(
                            "Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()"))
                    .addHeaderWriter(new org.springframework.security.web.header.writers.StaticHeadersWriter(
                            "Cross-Origin-Opener-Policy", "same-origin"))
                    // Suggestion 3: no other origin may embed our responses (images, scripts, JSON) in its own page.
                    .addHeaderWriter(new org.springframework.security.web.header.writers.StaticHeadersWriter(
                            "Cross-Origin-Resource-Policy", "same-origin"))
                    // HSTS on the https path: a request that arrived over https (directly, or through a proxy listed in the
                    // trusted proxies that said X-Forwarded-Proto: https), or every request when the admin declared that the
                    // dashboard is only ever opened over https (secure cookies). No includeSubDomains: other names under the
                    // same domain may be plain-http devices.
                    .httpStrictTransportSecurity(hsts -> hsts
                            .maxAgeInSeconds(31_536_000)
                            .includeSubDomains(false)
                            .requestMatcher(req -> req.isSecure() || policy.secureCookies())))
            .exceptionHandling(e -> e
                    .authenticationEntryPoint((req, res, ex) -> com.homelabhub.common.web.Problems.write(res, 401, "unauthenticated", "Sign in first."))
                    .accessDeniedHandler((req, res, ex) -> com.homelabhub.common.web.Problems.write(res, 403, "forbidden", "You may not do this.")));

        http.authorizeHttpRequests(a -> {
            if (open != null) {
                a.requestMatchers(open).permitAll();
            }
            a.requestMatchers("/actuator/health", "/actuator/health/**", "/api/auth/**").permitAll();
            // Every other actuator endpoint (metrics for Prometheus) is for the admin only; with no login there is no admin.
            if (props.auth().mode() == AuthProperties.Mode.NONE) {
                a.requestMatchers("/actuator", "/actuator/**").denyAll();
            } else {
                a.requestMatchers("/actuator", "/actuator/**").hasRole("ADMIN");
            }
            switch (props.auth().mode()) {
                case NONE -> a.anyRequest().permitAll();
                // EDIT (suggestion 5): reading stays open; every change, the admin area and the power actions need the login.
                case EDIT -> a.requestMatchers("/api/admin/**", "/api/actions/**").authenticated()
                        .requestMatchers((RequestMatcher) AuthSecurity::isWrite).authenticated()
                        .anyRequest().permitAll();
                // ALL: everything under /api needs the session. Static SPA files stay public: they contain no data.
                case ALL -> a.requestMatchers("/api/**").authenticated().anyRequest().permitAll();
            }
        });
        return http;
    }

    /** Anything but GET, HEAD, OPTIONS and TRACE. */
    public static boolean isWrite(jakarta.servlet.http.HttpServletRequest req) {
        return !OriginCheckFilter.SAFE.contains(req.getMethod());
    }

    public static void json(jakarta.servlet.http.HttpServletResponse res, HttpStatus status, String body) throws java.io.IOException {
        res.setStatus(status.value());
        res.setContentType("application/json");
        res.getOutputStream().write(body.getBytes(StandardCharsets.UTF_8));
    }
}
