package com.homelabhub.internal.history;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.homelabhub.internal.TestSupport;
import com.homelabhub.internal.config.ConfigStore;
import com.homelabhub.internal.proxmox.ProxmoxClient;
import com.homelabhub.internal.status.CheckResult;
import com.homelabhub.internal.status.Checker;
import com.homelabhub.internal.status.StatusService;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = "hub.status.auto-start=false")
@AutoConfigureMockMvc
class StatusHistoryTest {

    private static final Path DIR = TestSupport.tempDir();

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry r) {
        TestSupport.useTempDatabase(r, DIR);
    }

    @Autowired MockMvc mvc;
    @Autowired ConfigStore store;
    @Autowired StatusService status;
    @Autowired JdbcClient jdbc;
    @MockitoBean Checker checker;
    @MockitoBean ProxmoxClient proxmox;

    // ---------------------------------------------------------------- the arithmetic

    @Test
    void upAndDegradedCountAsUpDownAsDownAndUnknownAsNeither() {
        // 0..100: unknown until 10, up until 50, down until 60, degraded until 100
        StatusHistory.Summary s = StatusHistory.compute("UNKNOWN",
                List.of(new Object[] {"UP", 10L}, new Object[] {"DOWN", 50L}, new Object[] {"DEGRADED", 60L}), 0, 100);
        assertThat(s.upMs()).isEqualTo(80);
        assertThat(s.downMs()).isEqualTo(10);
        assertThat(s.uptimePercent()).isEqualTo(88.9);
        assertThat(s.incidents()).isEqualTo(1);
        assertThat(s.segments()).extracting(StatusHistory.Segment::state).containsExactly("UNKNOWN", "UP", "DOWN", "DEGRADED");
        assertThat(s.segments().get(0).toMs()).isEqualTo(10);
    }

    @Test
    void noKnownTimeMeansNoPercentageAndRepeatsAreIgnored() {
        assertThat(StatusHistory.compute("UNKNOWN", List.of(), 0, 100).uptimePercent()).isNull();
        StatusHistory.Summary s = StatusHistory.compute("UP", List.<Object[]>of(new Object[] {"UP", 40L}), 0, 100);
        assertThat(s.uptimePercent()).isEqualTo(100.0);
        assertThat(s.segments()).hasSize(1);
    }

    @Test
    void theStateBeforeTheWindowCarriesIn() {
        StatusHistory.Summary s = StatusHistory.compute("DOWN", List.<Object[]>of(new Object[] {"UP", 75L}), 0, 100);
        assertThat(s.downMs()).isEqualTo(75);
        assertThat(s.uptimePercent()).isEqualTo(25.0);
        assertThat(s.incidents()).isZero(); // it was already down when the window started
    }

    // ---------------------------------------------------------------- wired to the status rounds

    @Test
    void onlyChangesAreWrittenAndTheApiReportsEveryLight() throws Exception {
        jdbc.sql("DELETE FROM status_event").update(); // other tests share this database
        store.save("""
                version: 1
                groups:
                  - name: G
                    items:
                      - {name: A, status: {tcp: "a.lan:22"}}
                      - {name: Same check, status: {tcp: "a.lan:22"}}
                      - {name: B, status: {tcp: "b.lan:22"}}
                actions: []
                """, store.state().sha256(), "ui", null);
        when(checker.run(any())).thenReturn(CheckResult.up(3));
        status.runRound();
        status.runRound(); // no change: no new rows
        when(checker.run(any())).thenAnswer(i -> ((com.homelabhub.internal.config.DashboardConfig.StatusCheck) i.getArgument(0)).target().startsWith("b")
                ? CheckResult.down("connection refused") : CheckResult.up(3));
        status.runRound();
        long rows = jdbc.sql("SELECT COUNT(*) FROM status_event").query(Long.class).single();
        assertThat(rows).isEqualTo(3); // a up, b up, b down (the shared check is written once)

        assertThat(mvc.perform(get("/api/status/history")).andReturn().getResponse().getStatus()).isEqualTo(401);
        String body = mvc.perform(get("/api/status/history?hours=24").with(user("admin"))).andReturn().getResponse().getContentAsString();
        JsonNode items = new ObjectMapper().readTree(body).get("items");
        assertThat(items.has("item:g0.0")).isTrue();
        assertThat(items.has("item:g0.1")).isTrue();
        assertThat(items.get("item:g0.2").get("incidents").asInt()).isEqualTo(1);
        assertThat(items.get("item:g0.2").get("segments").get(items.get("item:g0.2").get("segments").size() - 1).get("state").asText()).isEqualTo("DOWN");
        assertThat(mvc.perform(get("/api/status/history?hours=0").with(user("admin"))).andReturn().getResponse().getStatus()).isEqualTo(422);
        assertThat(mvc.perform(get("/api/status/history?hours=721").with(user("admin"))).andReturn().getResponse().getStatus()).isEqualTo(422);
    }

    @Test
    void readingsTakenBeforeTheAppWasReadyAreRecordedOnceItIs() {
        store.save("""
                version: 1
                groups:
                  - name: G
                    items:
                      - {name: Early, status: {tcp: "early.lan:22"}}
                actions: []
                """, store.state().sha256(), "ui", null);
        when(checker.run(any())).thenReturn(CheckResult.up(3));
        status.runRound();
        jdbc.sql("DELETE FROM status_event").update(); // as if the listener had missed that first round
        StatusHistory fresh = new StatusHistory(jdbc, java.time.Clock.systemUTC(), status, 30);
        fresh.catchUp();
        fresh.catchUp(); // a repeat changes nothing
        List<String> rows = jdbc.sql("SELECT state FROM status_event").query(String.class).list();
        assertThat(rows).containsExactly("UP");
    }
}
