package com.homelabhub.auth;

import java.time.Clock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.web.embedded.tomcat.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.boot.web.servlet.server.Session;
import org.springframework.core.Ordered;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextRepository;

/**
 * The shared login: import it from the app's security configuration, provide a {@link LoginAudit} bean, and build the
 * filter chain with {@link AuthSecurity}. Settings stay under hub.auth.* and hub.security.* in every app.
 */
@Configuration
@EnableConfigurationProperties(AuthProperties.class)
@Import({AuthController.class, HostHeaderFilter.class})
public class AuthConfiguration {

    private static final Logger log = LoggerFactory.getLogger(AuthConfiguration.class);
    static final String HOST_PREFIX = "__Host-";

    @Bean
    SecurityContextRepository securityContextRepository() {
        return new HttpSessionSecurityContextRepository();
    }

    @Bean
    PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder(12);
    }

    /**
     * We authenticate through AuthController, never through Spring's user store. Declaring an empty one stops Boot from
     * creating a default "user" with a random password and printing it to the log.
     */
    @Bean
    org.springframework.security.core.userdetails.UserDetailsService noUsers() {
        return new org.springframework.security.provisioning.InMemoryUserDetailsManager();
    }

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }

    /** The admin's limiter: the dashboard login and the step-ups (Terminal, Docker). Members get their own (suggestion 4). */
    @Bean
    LoginRateLimiter loginRateLimiter(Clock clock) {
        return new LoginRateLimiter(clock);
    }

    /** At most two bcrypt comparisons at once in the whole app; a third caller gets 429 instead of waiting. */
    @Bean
    LoginGuard.BcryptSlots bcryptSlots() {
        return new LoginGuard.BcryptSlots(LoginGuard.BcryptSlots.DEFAULT);
    }

    @Bean
    LoginGuard loginGuard(LoginRateLimiter loginRateLimiter, LoginGuard.BcryptSlots bcryptSlots) {
        return new LoginGuard(loginRateLimiter, bcryptSlots);
    }

    /**
     * Two connector-level settings that a servlet filter cannot make:
     * <ul>
     *   <li>trusted proxies (suggestion 4): X-Forwarded-For/-Proto are believed only from those addresses, so the login limit
     *       counts real clients and cookies get the Secure flag for requests that reached the proxy over https;</li>
     *   <li>secure cookies on (every way in is https, suggestion 3): the session cookie gets the {@code __Host-} prefix, which
     *       the browser only accepts when it is Secure, has Path=/ and no Domain, so a sibling name cannot plant or
     *       overwrite it. Off by default because a Secure cookie is never stored over plain http.</li>
     * </ul>
     */
    @Bean
    WebServerFactoryCustomizer<TomcatServletWebServerFactory> hubAuthTomcat(AuthProperties props,
            @Value("${hub.security.secure-cookies:false}") boolean secureCookies) {
        IpRanges trusted = IpRanges.parse(props.security().trustedProxies(), "hub.security.trusted-proxies (HUB_TRUSTED_PROXIES / DOCS_TRUSTED_PROXIES)");
        return new OrderedCustomizer() {
            @Override
            public void customize(TomcatServletWebServerFactory factory) {
                if (!trusted.isEmpty()) {
                    factory.addEngineValves(new TrustedProxyValve(trusted));
                    log.info("Believing X-Forwarded-For and X-Forwarded-Proto from {} only", props.security().trustedProxies());
                }
                if (secureCookies && factory.getSession() != null) {
                    Session.Cookie cookie = factory.getSession().getCookie();
                    String name = cookie.getName() == null ? "JSESSIONID" : cookie.getName();
                    if (!name.startsWith(HOST_PREFIX)) {
                        cookie.setName(HOST_PREFIX + name);
                    }
                    cookie.setSecure(true);
                    cookie.setPath("/");
                    cookie.setDomain(null);
                }
            }

            @Override
            public int getOrder() {
                return Ordered.LOWEST_PRECEDENCE; // after Boot applied server.servlet.session.*
            }
        };
    }

    private abstract static class OrderedCustomizer implements WebServerFactoryCustomizer<TomcatServletWebServerFactory>, Ordered {}

    /** Suggestion 5: the open modes are a choice, but never a silent one. */
    @Bean
    InitializingBean authModeWarning(AuthProperties props) {
        return () -> {
            switch (props.auth().mode()) {
                case NONE -> log.warn("""

                        ************************************************************************************************
                        *  AUTH MODE IS 'none': THERE IS NO LOGIN. Anyone who can reach this port can use every page.   *
                        *  Editing the configuration is switched off in this mode (it could leak secrets). Set the      *
                        *  auth mode back to 'all' and a password hash unless this port is reachable by you alone.     *
                        ************************************************************************************************""");
                case EDIT -> log.warn("Auth mode is 'edit': pages can be READ without a login. Every change, the admin area and the "
                        + "power actions still need it.");
                default -> { }
            }
            if (!props.auth().passwordConfigured() && props.auth().mode() != AuthProperties.Mode.NONE) {
                log.warn("No password hash is set: nobody can sign in until one is configured.");
            }
        };
    }
}
