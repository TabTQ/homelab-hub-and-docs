package com.homelabhub.auth;

import jakarta.servlet.ServletException;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;
import org.apache.catalina.connector.Request;
import org.apache.catalina.connector.Response;
import org.apache.catalina.valves.ValveBase;

/**
 * Believes X-Forwarded-For and X-Forwarded-Proto only when the connection comes from a configured proxy
 * (HUB_TRUSTED_PROXIES / DOCS_TRUSTED_PROXIES), suggestion 4. Everything downstream then sees the real client:
 * {@code getRemoteAddr()} for the login limits and the audit logs, and {@code isSecure()} for the Secure flag on the
 * session and CSRF cookies and for HSTS (suggestions 2 and 3). From any other address the headers are ignored, so a LAN
 * client cannot pick its own rate-limit bucket or pretend to be https.
 *
 * <p>It is a Tomcat valve rather than a servlet filter because only the connector's own request decides whether Tomcat
 * marks the session cookie Secure.
 */
public final class TrustedProxyValve extends ValveBase {

    private final IpRanges trusted;

    public TrustedProxyValve(IpRanges trusted) {
        super(true);
        this.trusted = trusted;
    }

    @Override
    public void invoke(Request request, Response response) throws IOException, ServletException {
        String remote = request.getRemoteAddr();
        if (!trusted.contains(remote)) {
            getNext().invoke(request, response);
            return;
        }
        String origAddr = remote;
        String origHost = request.getRemoteHost();
        boolean origSecure = request.isSecure();
        String origScheme = request.getScheme();
        try {
            String client = clientAddress(remote, headerValues(request.getHeaders("X-Forwarded-For")), trusted);
            request.setRemoteAddr(client);
            request.setRemoteHost(client);
            String proto = last(headerValues(request.getHeaders("X-Forwarded-Proto")));
            if (proto != null) {
                boolean https = proto.toLowerCase(Locale.ROOT).equals("https");
                request.setSecure(https);
                request.getCoyoteRequest().scheme().setString(https ? "https" : "http");
            }
            getNext().invoke(request, response);
        } finally {
            request.setRemoteAddr(origAddr);
            request.setRemoteHost(origHost);
            request.setSecure(origSecure);
            request.getCoyoteRequest().scheme().setString(origScheme);
        }
    }

    /**
     * The client behind a chain of proxies: X-Forwarded-For read from the right, skipping trusted proxies; the first
     * address that is not one is the client. An entry that is not an IP address stops the walk (nothing left of it can be
     * believed) and the last address known is used.
     */
    static String clientAddress(String remote, List<String> forwardedFor, IpRanges trusted) {
        String current = remote;
        if (!trusted.contains(remote)) {
            return remote;
        }
        for (int i = forwardedFor.size() - 1; i >= 0; i--) {
            String entry = forwardedFor.get(i);
            if (IpRanges.literal(entry) == null) {
                return current;
            }
            current = stripBrackets(entry);
            if (!trusted.contains(current)) {
                return current;
            }
        }
        return current;
    }

    private static String stripBrackets(String s) {
        String t = s.strip();
        return t.startsWith("[") && t.endsWith("]") ? t.substring(1, t.length() - 1) : t;
    }

    static List<String> headerValues(Enumeration<String> headers) {
        List<String> out = new ArrayList<>();
        if (headers == null) {
            return out;
        }
        while (headers.hasMoreElements()) {
            String h = headers.nextElement();
            if (h == null) {
                continue;
            }
            for (String part : h.split(",")) {
                if (!part.isBlank()) {
                    out.add(part.strip());
                }
            }
        }
        return out;
    }

    private static String last(List<String> values) {
        return values.isEmpty() ? null : values.get(values.size() - 1);
    }
}
