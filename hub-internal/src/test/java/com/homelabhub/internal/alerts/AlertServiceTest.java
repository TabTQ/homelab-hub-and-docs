package com.homelabhub.internal.alerts;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.homelabhub.internal.TestSupport;
import com.homelabhub.internal.config.ConfigStore;
import com.homelabhub.internal.config.Issue;
import com.homelabhub.internal.proxmox.ProxmoxClient;
import com.homelabhub.internal.status.CheckResult;
import com.homelabhub.internal.status.Checker;
import com.homelabhub.internal.status.StatusService;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = "hub.status.auto-start=false")
@AutoConfigureMockMvc
class AlertServiceTest {

    private static final Path DIR = TestSupport.tempDir();
    record Got(String path, String title, String priority, String type, String body) {}
    static final LinkedBlockingQueue<Got> GOT = new LinkedBlockingQueue<>();
    static HttpServer server;

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry r) {
        TestSupport.useTempDatabase(r, DIR);
    }

    @BeforeAll
    static void startReceiver() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", ex -> {
            String body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            GOT.add(new Got(ex.getRequestURI().getPath(), ex.getRequestHeaders().getFirst("Title"), ex.getRequestHeaders().getFirst("Priority"),
                    ex.getRequestHeaders().getFirst("Content-Type"), body));
            ex.sendResponseHeaders(200, -1);
            ex.close();
        });
        server.start();
    }

    @AfterAll
    static void stopReceiver() {
        server.stop(0);
    }

    @BeforeEach
    void clear() {
        GOT.clear();
    }

    @Autowired MockMvc mvc;
    @Autowired ConfigStore store;
    @Autowired StatusService status;
    @MockitoBean Checker checker;
    @MockitoBean ProxmoxClient proxmox;

    private String base() {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    private void config(String alerts) {
        store.save("""
                version: 1
                %s
                groups:
                  - name: Lab
                    items:
                      - {name: Grafana, status: {tcp: "graf.lan:3000"}}
                      - {name: Same check, status: {tcp: "graf.lan:3000"}}
                actions: []
                """.formatted(alerts), store.state().sha256(), "ui", null);
    }

    @Test
    void aDownLightSendsOneNtfyMessageAndItsRecoveryFollows() throws Exception {
        config("alerts: {url: \"" + base() + "/homelab\", after: 0}");
        when(checker.run(any())).thenReturn(CheckResult.up(2));
        status.runRound(); // first reading: never an alert
        assertThat(GOT.poll(300, TimeUnit.MILLISECONDS)).isNull();

        when(checker.run(any())).thenReturn(CheckResult.down("connection refused"));
        status.runRound();
        Got down = GOT.poll(5, TimeUnit.SECONDS);
        assertThat(down).isNotNull();
        assertThat(down.path()).isEqualTo("/homelab");
        assertThat(down.title()).isEqualTo("Homelab: Grafana down");
        assertThat(down.priority()).isEqualTo("high");
        assertThat(down.body()).startsWith("Grafana is down: connection refused");
        assertThat(GOT.poll(300, TimeUnit.MILLISECONDS)).as("two items on one check send one message").isNull();

        when(checker.run(any())).thenReturn(CheckResult.up(2));
        status.runRound();
        Got up = GOT.poll(5, TimeUnit.SECONDS);
        assertThat(up.title()).isEqualTo("Homelab: Grafana recovered");
        assertThat(up.body()).startsWith("Grafana is back up after");
    }

    @Test
    void aBlipShorterThanTheWaitSendsNothing() throws Exception {
        config("alerts: {url: \"" + base() + "/x\", after: 30}");
        when(checker.run(any())).thenReturn(CheckResult.up(2));
        status.runRound();
        when(checker.run(any())).thenReturn(CheckResult.down("timeout"));
        status.runRound();
        when(checker.run(any())).thenReturn(CheckResult.up(2));
        status.runRound();
        assertThat(GOT.poll(500, TimeUnit.MILLISECONDS)).isNull();
    }

    @Test
    void jsonFormatAndTheTestEndpoint() throws Exception {
        config("alerts: {url: \"" + base() + "/hook\", format: json}");
        assertThat(mvc.perform(post("/api/admin/alerts/test").with(csrf())).andReturn().getResponse().getStatus()).isEqualTo(401);
        String r = mvc.perform(post("/api/admin/alerts/test").with(user("admin")).with(csrf())).andReturn().getResponse().getContentAsString();
        assertThat(r).contains("\"ok\":true");
        Got g = GOT.poll(5, TimeUnit.SECONDS);
        assertThat(g.type()).isEqualTo("application/json");
        assertThat(g.body()).startsWith("{\"event\":\"test\",\"name\":\"Homelab Hub\"");
        String state = mvc.perform(get("/api/alerts").with(user("admin"))).andReturn().getResponse().getContentAsString();
        assertThat(state).contains("\"configured\":true").contains("\"format\":\"json\"").doesNotContain("/hook");
    }

    @Test
    void theParserChecksTheAddressAndKeepsSecretReferences() {
        var issues = store.validate("version: 1\nalerts: {url: \"ftp://x\"}\ngroups: []\n").issues();
        assertThat(issues).anyMatch(i -> i.level() == Issue.Level.ERROR && i.path().equals("alerts.url"));
        var ok = store.validate("version: 1\nalerts: {url: \"https://ntfy.sh/${secret:NTFY_TOPIC}\", after: 120, recovery: false}\ngroups: []\n");
        assertThat(ok.issues()).noneMatch(i -> i.level() == Issue.Level.ERROR);
        assertThat(ok.config().alerts().url()).isEqualTo("https://ntfy.sh/${secret:NTFY_TOPIC}");
        assertThat(ok.config().alerts().afterSeconds()).isEqualTo(120);
        assertThat(ok.config().alerts().recovery()).isFalse();
        assertThat(AlertService.json("down", "A \"b\"", "x\ny", java.time.Duration.ofSeconds(61)))
                .isEqualTo("{\"event\":\"down\",\"name\":\"A \\\"b\\\"\",\"message\":\"x\\u000ay\",\"downSeconds\":61}");
        assertThat(AlertService.clean("Ünïcode\r\nX")).isEqualTo("?n?code??X");
        assertThat(List.of(AlertService.redact("https://ntfy.sh/secret-topic"))).containsExactly("https://ntfy.sh/…");
    }
}
