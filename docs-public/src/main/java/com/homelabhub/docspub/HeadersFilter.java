package com.homelabhub.docspub;

import com.homelabhub.common.web.SecurityHeadersFilter;
import java.util.Map;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

/** Headers on every response, 404s included (plan 5.5, D7). Bundle and asset routes send their own CSP. */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class HeadersFilter extends SecurityHeadersFilter {

    static final String PAGE_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
            + "font-src 'self'; frame-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; "
            + "frame-ancestors 'none'";

    public HeadersFilter() {
        // /app/ and /a/ send their own sandbox policy.
        super(new Policy(PAGE_CSP, Map.of("X-Robots-Tag", "noindex, nofollow"),
                path -> path.startsWith("/app/") || path.startsWith("/a/"), path -> false));
    }
}
