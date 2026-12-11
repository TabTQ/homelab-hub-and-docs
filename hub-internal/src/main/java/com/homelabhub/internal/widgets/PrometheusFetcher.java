package com.homelabhub.internal.widgets;

import com.fasterxml.jackson.databind.JsonNode;
import com.homelabhub.internal.config.DashboardConfig.WidgetSpec;
import com.homelabhub.internal.config.SecretStore;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * Up to six PromQL instant queries shown as one line ("CPU 12% · Temp 48 °C"). Uses the standard HTTP API
 * (GET /api/v1/query). A query that returns several series shows the first; one that fails shows a dash, not an error
 * for the whole widget, so one typo does not hide the other numbers.
 */
@Component
public class PrometheusFetcher implements WidgetFetcher {

    @Override
    public String type() {
        return "prometheus";
    }

    @Override
    public Map<String, Object> fetch(WidgetSpec spec, SecretStore secrets, WidgetHttp http) {
        Map<String, String> headers = new LinkedHashMap<>();
        if (spec.options().containsKey("username")) {
            String pw = Support.credential(spec, "password", secrets);
            String raw = spec.options().get("username") + ":" + pw;
            headers.put("Authorization", "Basic " + Base64.getEncoder().encodeToString(raw.getBytes(StandardCharsets.UTF_8)));
        }
        List<Map<String, Object>> values = new ArrayList<>();
        int answered = 0;
        WidgetException last = null;
        for (int i = 0; i < 6 && spec.options().containsKey("q" + i + ".query"); i++) {
            String label = spec.options().get("q" + i + ".label");
            String unit = spec.options().getOrDefault("q" + i + ".unit", "");
            Map<String, Object> v = new LinkedHashMap<>();
            v.put("label", label);
            v.put("unit", unit);
            try {
                Double d = query(spec, http, headers, spec.options().get("q" + i + ".query"));
                v.put("value", d);
                v.put("text", d == null ? "–" : format(d));
                answered++;
            } catch (WidgetException e) {
                if (e.code() == WidgetException.Code.UNREACHABLE || e.code() == WidgetException.Code.TIMEOUT
                        || e.code() == WidgetException.Code.UNAUTHORIZED || e.code() == WidgetException.Code.CERT_MISMATCH) {
                    throw e; // the server itself is the problem: say so once
                }
                last = e;
                v.put("value", null);
                v.put("text", "–");
                v.put("error", e.getMessage());
            }
            values.add(v);
        }
        if (answered == 0 && last != null) {
            throw last;
        }
        return Map.of("values", values);
    }

    private Double query(WidgetSpec spec, WidgetHttp http, Map<String, String> headers, String promql) {
        String url = Support.base(spec) + "/api/v1/query?query=" + URLEncoder.encode(promql, StandardCharsets.UTF_8);
        WidgetHttp.Response r = http.get(url, headers);
        if (r.status() == 400 || r.status() == 422) {
            JsonNode n = Support.parse(r.body(), "Prometheus");
            throw new WidgetException(WidgetException.Code.BAD_RESPONSE, "Query rejected: " + n.path("error").asText("bad query"));
        }
        WidgetHttp.requireOk(r, "Prometheus");
        JsonNode n = Support.parse(r.body(), "Prometheus");
        if (!"success".equals(n.path("status").asText())) {
            throw new WidgetException(WidgetException.Code.BAD_RESPONSE, "Prometheus: " + n.path("error").asText("query failed"));
        }
        JsonNode data = n.path("data");
        JsonNode value = switch (data.path("resultType").asText()) {
            case "vector" -> data.path("result").path(0).path("value");
            case "scalar" -> data.path("result");
            default -> null;
        };
        if (value == null || !value.isArray() || value.size() < 2) {
            return null; // an empty vector: nothing matched right now
        }
        try {
            double d = Double.parseDouble(value.get(1).asText());
            return Double.isFinite(d) ? d : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** 1234 -> "1,234", 12.34 -> "12.3", 0.0123 -> "0.012". */
    static String format(double d) {
        double a = Math.abs(d);
        if (a >= 100) {
            return String.format(java.util.Locale.ROOT, "%,.0f", d);
        }
        if (a >= 1 || a == 0) {
            String s = String.format(java.util.Locale.ROOT, "%.1f", d);
            return s.endsWith(".0") ? s.substring(0, s.length() - 2) : s;
        }
        return String.format(java.util.Locale.ROOT, "%.2g", d);
    }
}
