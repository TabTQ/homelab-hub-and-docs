package com.homelabhub.internal.widgets;

import com.fasterxml.jackson.databind.JsonNode;
import com.homelabhub.internal.config.DashboardConfig.WidgetSpec;
import com.homelabhub.internal.config.SecretStore;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * Outdoor air where you live, from Open-Meteo's free air-quality API (no key, no account). The numbers are a model
 * estimate for the coordinates (CAMS), not a station reading. The headline is India's AQI (CPCB scale) worked out from
 * the current PM2.5 and PM10, with the US AQI alongside, so "close the windows, run the purifier" is one glance.
 */
@Component
public class AirQualityFetcher implements WidgetFetcher {

    /** CPCB breakpoints: concentration upper bounds (ug/m3) for AQI 50, 100, 200, 300, 400, 500. */
    private static final double[] PM25 = {30, 60, 90, 120, 250, 380};
    private static final double[] PM10 = {50, 100, 250, 350, 430, 510};
    private static final int[] AQI = {50, 100, 200, 300, 400, 500};
    private static final String[] CATEGORY = {"Good", "Satisfactory", "Moderate", "Poor", "Very poor", "Severe"};

    @Override
    public String type() {
        return "airquality";
    }

    @Override
    public Map<String, Object> fetch(WidgetSpec spec, SecretStore secrets, WidgetHttp http) {
        String lat = spec.options().get("latitude"), lon = spec.options().get("longitude");
        if (lat == null || lon == null) {
            throw new WidgetException(WidgetException.Code.NOT_CONFIGURED, "The widget needs latitude and longitude");
        }
        String url = Support.base(spec) + "/v1/air-quality?latitude=" + lat + "&longitude=" + lon
                + "&current=pm2_5,pm10,us_aqi&timezone=auto";
        WidgetHttp.Response r = http.get(url, Map.of());
        WidgetHttp.requireOk(r, "Open-Meteo");
        JsonNode cur = Support.parse(r.body(), "Open-Meteo").path("current");
        if (!cur.path("pm2_5").isNumber() || !cur.path("pm10").isNumber()) {
            throw new WidgetException(WidgetException.Code.BAD_RESPONSE, "Open-Meteo sent no PM2.5/PM10 for these coordinates");
        }
        double pm25 = cur.path("pm2_5").asDouble(), pm10 = cur.path("pm10").asDouble();
        int aqi = Math.max(subIndex(pm25, PM25), subIndex(pm10, PM10));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("aqi", aqi);
        out.put("category", category(aqi));
        out.put("band", band(aqi));
        out.put("pm25", Support.round1(pm25));
        out.put("pm10", Support.round1(pm10));
        out.put("usAqi", cur.path("us_aqi").isNumber() ? cur.path("us_aqi").asInt() : null);
        out.put("time", cur.path("time").asText(null));
        return out;
    }

    /** Linear interpolation inside the CPCB band the concentration falls in; capped at 500. */
    static int subIndex(double c, double[] bounds) {
        double lowC = 0;
        int lowI = 0;
        for (int i = 0; i < bounds.length; i++) {
            if (c <= bounds[i]) {
                return (int) Math.round(lowI + (AQI[i] - lowI) * (c - lowC) / (bounds[i] - lowC));
            }
            lowC = bounds[i];
            lowI = AQI[i];
        }
        return 500;
    }

    static String category(int aqi) {
        for (int i = 0; i < AQI.length; i++) {
            if (aqi <= AQI[i]) {
                return CATEGORY[i];
            }
        }
        return CATEGORY[CATEGORY.length - 1];
    }

    /** ok / warn / bad, for the colour of the line. */
    static String band(int aqi) {
        return aqi <= 100 ? "ok" : aqi <= 200 ? "warn" : "bad";
    }
}
