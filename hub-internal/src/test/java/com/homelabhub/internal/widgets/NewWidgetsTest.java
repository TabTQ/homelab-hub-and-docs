package com.homelabhub.internal.widgets;

import static com.github.tomakehurst.wiremock.client.WireMock.*;
import static com.github.tomakehurst.wiremock.core.WireMockConfiguration.options;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.github.tomakehurst.wiremock.WireMockServer;
import com.homelabhub.internal.config.ConfigParser;
import com.homelabhub.internal.config.DashboardConfig;
import com.homelabhub.internal.config.DashboardConfig.WidgetSpec;
import com.homelabhub.internal.config.Issue;
import com.homelabhub.internal.config.SecretStore;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** The two v2 widgets: Prometheus queries and outdoor air quality. */
class NewWidgetsTest {

    private static WireMockServer server;
    @TempDir Path dir;
    SecretStore secrets;

    @BeforeAll
    static void start() {
        server = new WireMockServer(options().dynamicPort());
        server.start();
    }

    @AfterAll
    static void stop() {
        server.stop();
    }

    @BeforeEach
    void setUp() throws Exception {
        server.resetAll();
        Path f = dir.resolve("secrets.env");
        com.homelabhub.internal.TestSupport.writeSecrets(f, "PROM_PW=prom-pass\n");
        secrets = new SecretStore(f.toString(), dir.toString());
    }

    private String base() {
        return "http://localhost:" + server.port();
    }

    private WidgetHttp http(WidgetSpec s) {
        return new WidgetHttp(s, Duration.ofSeconds(2), Duration.ofSeconds(2));
    }

    // ---------------------------------------------------------------- prometheus

    @Test
    @SuppressWarnings("unchecked")
    void prometheusRunsEachQueryAndOneBadQueryOnlyBlanksItsOwnNumber() {
        server.stubFor(get(urlPathEqualTo("/api/v1/query")).withQueryParam("query", equalTo("up_cpu"))
                .willReturn(okJson("{\"status\":\"success\",\"data\":{\"resultType\":\"vector\",\"result\":[{\"metric\":{},\"value\":[1700000000,\"12.345\"]}]}}")));
        server.stubFor(get(urlPathEqualTo("/api/v1/query")).withQueryParam("query", equalTo("scalar(42)"))
                .willReturn(okJson("{\"status\":\"success\",\"data\":{\"resultType\":\"scalar\",\"result\":[1700000000,\"4200\"]}}")));
        server.stubFor(get(urlPathEqualTo("/api/v1/query")).withQueryParam("query", equalTo("nothing"))
                .willReturn(okJson("{\"status\":\"success\",\"data\":{\"resultType\":\"vector\",\"result\":[]}}")));
        server.stubFor(get(urlPathEqualTo("/api/v1/query")).withQueryParam("query", equalTo("bad(("))
                .willReturn(aResponse().withStatus(400).withBody("{\"status\":\"error\",\"error\":\"parse error\"}")));
        WidgetSpec s = new WidgetSpec("prometheus", base(), "system", null, Map.of(
                "q0.label", "CPU", "q0.query", "up_cpu", "q0.unit", "%",
                "q1.label", "Big", "q1.query", "scalar(42)",
                "q2.label", "None", "q2.query", "nothing",
                "q3.label", "Typo", "q3.query", "bad(("));
        Map<String, Object> d = new PrometheusFetcher().fetch(s, secrets, http(s));
        List<Map<String, Object>> v = (List<Map<String, Object>>) d.get("values");
        assertThat(v).extracting(m -> m.get("text")).containsExactly("12.3", "4,200", "–", "–");
        assertThat(v.get(0).get("unit")).isEqualTo("%");
        assertThat(v.get(3).get("error").toString()).contains("parse error");
    }

    @Test
    void prometheusSendsBasicAuthOnlyWhenConfiguredAndReportsRefusalOnce() {
        server.stubFor(get(urlPathEqualTo("/api/v1/query")).willReturn(aResponse().withStatus(401)));
        WidgetSpec s = new WidgetSpec("prometheus", base(), "system", null,
                Map.of("username", "hub", "password", "${secret:PROM_PW}", "q0.label", "A", "q0.query", "up"));
        assertThatThrownBy(() -> new PrometheusFetcher().fetch(s, secrets, http(s)))
                .isInstanceOf(WidgetException.class).extracting("code").isEqualTo(WidgetException.Code.UNAUTHORIZED);
        server.verify(getRequestedFor(urlPathEqualTo("/api/v1/query")).withHeader("Authorization", equalTo("Basic aHViOnByb20tcGFzcw==")));
        assertThat(PrometheusFetcher.format(0.01234)).isEqualTo("0.012");
        assertThat(PrometheusFetcher.format(7.0)).isEqualTo("7");
    }

    // ---------------------------------------------------------------- air quality

    @Test
    void airQualityGivesTheIndianAqiFromPmWithTheUsAqiAlongside() {
        server.stubFor(get(urlPathEqualTo("/v1/air-quality")).withQueryParam("latitude", equalTo("28.61")).withQueryParam("longitude", equalTo("77.21"))
                .willReturn(okJson("{\"current\":{\"time\":\"2026-12-12T09:00\",\"pm2_5\":180.4,\"pm10\":260.0,\"us_aqi\":231}}")));
        WidgetSpec s = new WidgetSpec("airquality", base(), "system", null, Map.of("latitude", "28.61", "longitude", "77.21"));
        Map<String, Object> d = new AirQualityFetcher().fetch(s, secrets, http(s));
        // PM2.5 180.4 sits in 121..250 (AQI 301..400): 300 + 100*(180.4-120)/130 = 346
        assertThat(d).containsEntry("aqi", 346).containsEntry("category", "Very poor").containsEntry("band", "bad")
                .containsEntry("pm25", 180.4).containsEntry("usAqi", 231);
        assertThat(AirQualityFetcher.subIndex(30, new double[] {30, 60, 90, 120, 250, 380})).isEqualTo(50);
        assertThat(AirQualityFetcher.subIndex(999, new double[] {30, 60, 90, 120, 250, 380})).isEqualTo(500);
        assertThat(AirQualityFetcher.category(45)).isEqualTo("Good");
        assertThat(AirQualityFetcher.band(150)).isEqualTo("warn");
    }

    @Test
    void airQualityWithoutPmIsABadResponseNotAZero() {
        server.stubFor(get(urlPathEqualTo("/v1/air-quality")).willReturn(okJson("{\"current\":{}}")));
        WidgetSpec s = new WidgetSpec("airquality", base(), "system", null, Map.of("latitude", "1.0", "longitude", "2.0"));
        assertThatThrownBy(() -> new AirQualityFetcher().fetch(s, secrets, http(s)))
                .isInstanceOf(WidgetException.class).extracting("code").isEqualTo(WidgetException.Code.BAD_RESPONSE);
    }

    // ---------------------------------------------------------------- dashboard.yaml

    private ConfigParser.Result parse(String widget) {
        return new ConfigParser(name -> true).parse("""
                version: 1
                groups:
                  - name: G
                    items:
                      - name: W
                        widget: %s
                """.formatted(widget));
    }

    private WidgetSpec firstWidget(ConfigParser.Result r) {
        return ((DashboardConfig.Item) ((DashboardConfig.Group) r.config().groups().get(0)).entries().get(0)).widget();
    }

    @Test
    void theNewWidgetsNeedNoPasswordAndCheckTheirOwnFields() {
        ConfigParser.Result air = parse("{type: airquality, latitude: 28.61, longitude: 77.21}");
        assertThat(air.issues()).noneMatch(i -> i.level() == Issue.Level.ERROR);
        assertThat(firstWidget(air).url()).isEqualTo("https://air-quality-api.open-meteo.com");
        assertThat(parse("{type: airquality, latitude: 95, longitude: 77}").issues())
                .anyMatch(i -> i.level() == Issue.Level.ERROR && i.path().endsWith("latitude"));

        ConfigParser.Result prom = parse("{type: prometheus, url: \"http://prom.lan:9090\", queries: [{label: CPU, query: \"up\", unit: \"%\"}]}");
        assertThat(prom.issues()).noneMatch(i -> i.level() == Issue.Level.ERROR);
        assertThat(firstWidget(prom).options()).containsEntry("q0.query", "up").containsEntry("q0.unit", "%");
        assertThat(parse("{type: prometheus, url: \"http://prom.lan:9090\"}").issues())
                .anyMatch(i -> i.level() == Issue.Level.ERROR && i.path().endsWith("queries"));
        assertThat(parse("{type: prometheus, url: \"http://p:9090\", username: hub, password: plain, queries: [{label: A, query: up}]}").issues())
                .anyMatch(i -> i.level() == Issue.Level.ERROR && i.path().endsWith("password"));
        // the old widgets still require their login
        assertThat(parse("{type: filebrowser, url: \"http://fb.lan\"}").issues())
                .anyMatch(i -> i.level() == Issue.Level.ERROR && i.path().endsWith("username"));
    }
}
