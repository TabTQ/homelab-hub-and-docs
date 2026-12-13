package com.homelabhub.pub;

import java.util.Map;
import org.springframework.stereotype.Component;

/** hub-public's headers: the shared public-app filter (web-common) with the portfolio's policy. */
@Component
public class SecurityHeadersFilter extends com.homelabhub.common.web.SecurityHeadersFilter {

    static final String PAGE_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            + "img-src 'self' data: https:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; "
            + "form-action 'none'; frame-ancestors 'none'";

    public SecurityHeadersFilter() {
        // The page itself is a plain file with only a last-modified date, so browsers would otherwise keep an old copy for hours and
        // keep loading the old scripts after a deploy. no-cache = ask every time; the server answers 304 when nothing changed.
        super(new Policy(PAGE_CSP, Map.of(), path -> false, SecurityHeadersFilter::isHtmlDocument));
    }

    /** The HTML document only: the hashed files under /assets keep their caching, and the data endpoint sets its own header. */
    static boolean isHtmlDocument(String path) {
        return "/".equals(path) || path.endsWith(".html");
    }
}
