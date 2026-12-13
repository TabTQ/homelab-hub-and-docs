package com.homelabhub.internal.auth;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.homelabhub.internal.TestSupport;
import com.homelabhub.internal.proxmox.ProxmoxClient;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

/** Suggestion 11: Prometheus behind the admin login, login metrics, request ids, RFC 9457 error bodies. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@org.springframework.boot.test.autoconfigure.actuate.observability.AutoConfigureObservability // Prometheus is off in tests otherwise
class ObservabilityApiTest {

    private static final Path DIR = TestSupport.tempDir();
    private static final String PASSWORD = "correct horse battery staple";
    private static final ObjectMapper M = new ObjectMapper();

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry r) {
        TestSupport.useTempDatabase(r, DIR);
        r.add("hub.auth.password-hash", () -> new BCryptPasswordEncoder(4).encode(PASSWORD));
        r.add("hub.auth.mode", () -> "all");
        r.add("hub.status.auto-start", () -> "false");
    }

    @LocalServerPort int port;
    @MockitoBean ProxmoxClient proxmox;

    private final CookieManager cookies = new CookieManager(null, CookiePolicy.ACCEPT_ALL);
    private final HttpClient http = HttpClient.newBuilder().cookieHandler(cookies).build();

    private HttpResponse<String> call(String method, String path, String body, String requestId) throws Exception {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path));
        if (body != null) {
            b.header("Content-Type", "application/json");
        }
        if (requestId != null) {
            b.header("X-Request-Id", requestId);
        }
        b.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
        return http.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void prometheusNeedsTheAdminAndCountsFailedLogins() throws Exception {
        HttpResponse<String> anon = call("GET", "/actuator/prometheus", null, null);
        assertThat(anon.statusCode()).isEqualTo(401);
        JsonNode problem = M.readTree(anon.body());
        assertThat(problem.path("error").asText()).isEqualTo("unauthenticated");
        assertThat(problem.path("status").asInt()).isEqualTo(401);
        assertThat(problem.path("title").asText()).isEqualTo("Unauthorized");
        assertThat(anon.headers().firstValue("Content-Type").orElse("")).startsWith("application/problem+json");
        assertThat(call("GET", "/actuator/health", null, null).statusCode()).isEqualTo(200);

        assertThat(call("POST", "/api/auth/login", "{\"password\":\"wrong\"}", null).statusCode()).isEqualTo(401);
        assertThat(call("POST", "/api/auth/login", "{\"password\":\"" + PASSWORD + "\"}", null).statusCode()).isEqualTo(200);
        HttpResponse<String> metrics = call("GET", "/actuator/prometheus", null, null);
        assertThat(metrics.statusCode()).isEqualTo(200);
        assertThat(metrics.body())
                .containsPattern("homelab_login_attempts_total\\{.*kind=\"admin\".*result=\"failed\".*\\} 1\\.0")
                .containsPattern("homelab_login_attempts_total\\{.*result=\"ok\".*\\} 1\\.0")
                .contains("application=\"hub-internal\"");
    }

    @Test
    void everyResponseCarriesARequestIdAndErrorsKeepTheirOldFields() throws Exception {
        HttpResponse<String> given = call("GET", "/api/auth/status", null, "trace-42");
        assertThat(given.headers().firstValue("X-Request-Id")).contains("trace-42");
        HttpResponse<String> made = call("GET", "/api/auth/status", null, null);
        assertThat(made.headers().firstValue("X-Request-Id").orElse("")).hasSize(36);

        HttpResponse<String> bad = call("POST", "/api/auth/login", "{not json", null);
        assertThat(bad.statusCode()).isEqualTo(400);
        JsonNode b = M.readTree(bad.body());
        assertThat(b.path("error").asText()).isNotEmpty();
        assertThat(b.path("message").asText()).isNotEmpty();
        assertThat(b.path("status").asInt()).isEqualTo(400);
        assertThat(b.path("detail").asText()).isEqualTo(b.path("message").asText());
        assertThat(b.path("type").asText()).startsWith("urn:homelab-hub:problem:");
    }
}
