package com.homelabhub.internal.auth;

import static org.assertj.core.api.Assertions.assertThat;

import com.homelabhub.internal.TestSupport;
import com.homelabhub.internal.proxmox.ProxmoxClient;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

/**
 * Suggestions 2-4 behind a proxy on the same machine (tailscale serve, cloudflared): with 127.0.0.1 trusted, the login
 * limit counts the address the proxy names, and a request the proxy received over https gets Secure cookies and HSTS
 * while plain-http use on the LAN keeps working.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class TrustedProxyTest {

    private static final Path DIR = TestSupport.tempDir();
    private static final String PASSWORD = "proxy-pass";

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry r) {
        TestSupport.useTempDatabase(r, DIR);
        r.add("hub.auth.password-hash", () -> new BCryptPasswordEncoder(4).encode(PASSWORD));
        r.add("hub.auth.mode", () -> "all");
        r.add("hub.security.trusted-proxies", () -> "127.0.0.1,::1");
    }

    @LocalServerPort int port;
    @MockitoBean ProxmoxClient proxmox;

    private final HttpClient http = HttpClient.newHttpClient();

    private HttpResponse<String> login(String forwardedFor, String proto, String password) throws Exception {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/auth/login"))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString("{\"password\":\"" + password + "\"}"));
        if (forwardedFor != null) {
            b.header("X-Forwarded-For", forwardedFor);
        }
        if (proto != null) {
            b.header("X-Forwarded-Proto", proto);
        }
        return http.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void eachForwardedClientHasItsOwnLimit() throws Exception {
        for (int i = 0; i < 5; i++) {
            assertThat(login("192.0.2.10", null, "wrong").statusCode()).isEqualTo(401);
        }
        assertThat(login("192.0.2.10", null, "wrong").statusCode()).isEqualTo(429);
        // Without the proxy setting all of these would share 127.0.0.1 and be locked out together.
        assertThat(login("192.0.2.11", null, PASSWORD).statusCode()).isEqualTo(200);
    }

    @Test
    void httpsAtTheProxyMeansSecureCookiesAndHsts() throws Exception {
        HttpResponse<String> r = login("192.0.2.20", "https", PASSWORD);
        assertThat(r.statusCode()).isEqualTo(200);
        List<String> cookies = r.headers().allValues("Set-Cookie");
        assertThat(cookies).anyMatch(c -> c.startsWith("HUBSESSION=") && c.contains("Secure"));
        assertThat(r.headers().firstValue("Strict-Transport-Security")).isPresent();

        HttpResponse<String> plain = login("192.0.2.21", null, PASSWORD);
        assertThat(plain.headers().allValues("Set-Cookie")).anyMatch(c -> c.startsWith("HUBSESSION=") && !c.contains("Secure"));
        assertThat(plain.headers().firstValue("Strict-Transport-Security")).isEmpty();
    }
}
