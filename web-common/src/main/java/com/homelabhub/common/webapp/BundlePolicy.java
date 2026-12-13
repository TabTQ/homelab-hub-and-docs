package com.homelabhub.common.webapp;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The Content-Security-Policy of an uploaded webapp's files (plan D10), the same in the Docs preview (docs-internal) and on
 * the public site (docs-public): a sandbox even when a file is opened directly, scripts and styles only from the bundle and
 * the CDNs the page allows, fetches only to its own origin.
 */
public final class BundlePolicy {

    /** The CDNs a webapp page may allow, by the key stored in its settings. */
    public static final Map<String, String> CDNS;

    static {
        Map<String, String> m = new LinkedHashMap<>();
        m.put("cdnjs", "https://cdnjs.cloudflare.com");
        m.put("jsdelivr", "https://cdn.jsdelivr.net");
        m.put("unpkg", "https://unpkg.com");
        CDNS = Collections.unmodifiableMap(m);
    }

    private BundlePolicy() {}

    /** @param settings the page's webapp settings ({@code cdns}: an array of keys); null = none allowed */
    public static String csp(JsonNode settings, String frameAncestors) {
        List<String> keys = new ArrayList<>();
        if (settings != null) {
            settings.path("cdns").forEach(c -> keys.add(c.asText()));
        }
        return csp(keys, frameAncestors);
    }

    public static String csp(Iterable<String> cdnKeys, String frameAncestors) {
        StringBuilder src = new StringBuilder("'self'");
        for (String key : cdnKeys) {
            String origin = CDNS.get(key);
            if (origin != null && src.indexOf(origin) < 0) {
                src.append(' ').append(origin);
            }
        }
        return "sandbox allow-scripts; default-src " + src + " data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'self'; "
                + "frame-ancestors " + frameAncestors + "; base-uri 'self'; form-action 'none'";
    }
}
