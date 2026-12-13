package com.homelabhub.common.web;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;

/**
 * Error bodies of every API: the fields the browser code has always read ({@code error}, a stable code, and
 * {@code message}, a sentence for people, plus extras such as {@code retryAfterSeconds}) together with the RFC 9457
 * problem fields {@code type}, {@code title}, {@code status} and {@code detail}. Fields a body already has are never
 * overwritten.
 */
public final class Problems {

    /** A problem type per error code; no page is served there, the URN only names the kind of problem. */
    public static final String TYPE_PREFIX = "urn:homelab-hub:problem:";

    private static final ObjectMapper JSON = new ObjectMapper();

    private Problems() {}

    public static Map<String, Object> body(int status, String error, String message) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("error", error);
        if (message != null) {
            m.put("message", message);
        }
        return enrich(status, m);
    }

    /** A copy of {@code body} with the problem fields added where missing. */
    public static Map<String, Object> enrich(int status, Map<?, ?> body) {
        Map<String, Object> m = new LinkedHashMap<>();
        body.forEach((k, v) -> m.put(String.valueOf(k), v));
        Object error = m.get("error");
        m.putIfAbsent("type", error instanceof String s && s.matches("[a-z0-9_]{1,40}") ? TYPE_PREFIX + s : "about:blank");
        m.putIfAbsent("title", title(status));
        m.putIfAbsent("status", status);
        Object message = m.get("message");
        if (message != null) {
            m.putIfAbsent("detail", message);
        }
        return m;
    }

    /** A stable code for a status that has no code of its own ("not_found", "method_not_allowed"). */
    public static String code(int status) {
        HttpStatus s = HttpStatus.resolve(status);
        return s == null ? "error" : s.name().toLowerCase(Locale.ROOT);
    }

    public static String title(int status) {
        HttpStatus s = HttpStatus.resolve(status);
        return s == null ? "Error" : s.getReasonPhrase();
    }

    public static byte[] json(int status, String error, String message) {
        try {
            return JSON.writeValueAsBytes(body(status, error, message));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    /** For filters that answer before any controller runs. */
    public static void write(HttpServletResponse res, int status, String error, String message) throws IOException {
        byte[] bytes = json(status, error, message);
        res.setStatus(status);
        res.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        res.setCharacterEncoding(StandardCharsets.UTF_8.name());
        res.setContentLength(bytes.length);
        res.getOutputStream().write(bytes);
    }
}
