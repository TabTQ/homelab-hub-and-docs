package com.homelabhub.internal.legacy;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.homelabhub.internal.TestSupport;
import com.homelabhub.internal.audit.AuditLog;
import com.homelabhub.internal.config.SecretStore;
import com.homelabhub.internal.proxmox.ProxmoxClient;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/** Suggestion 1: the legacy power routes need the key from secrets.env or an allowed address. */
@SpringBootTest
@AutoConfigureMockMvc
class LegacyAccessTest {

    private static final Path DIR = TestSupport.tempDir();
    static final String KEY = "0123456789abcdef0123456789abcdef0123456789abcdef";

    static {
        try {
            Path f = DIR.resolve("secrets.env");
            Files.writeString(f, "LEGACY_API_KEY=" + KEY + "\n");
            Files.setPosixFilePermissions(f, PosixFilePermissions.fromString("rw-------"));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry r) {
        TestSupport.useTempDatabase(r, DIR);
        r.add("hub.legacy.allowed-networks", () -> "192.0.2.0/28, 2001:db8::5");
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @MockitoBean ProxmoxClient proxmox;

    @BeforeEach
    void clean() {
        jdbc.update("DELETE FROM audit_log");
        Mockito.reset(proxmox);
    }

    private static RequestPostProcessor from(String ip) {
        return r -> {
            r.setRemoteAddr(ip);
            return r;
        };
    }

    @Test
    void withoutTheKeyEvenTheLanIsRefused() throws Exception {
        mvc.perform(post("/node/pve/shutdown").with(from("192.168.1.20")))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string("WWW-Authenticate", org.hamcrest.Matchers.startsWith("Bearer")))
                .andExpect(jsonPath("$.error").value("Unauthorized"));
        mvc.perform(get("/wake/mac/AA:BB:CC:DD:EE:01").with(from("127.0.0.1"))).andExpect(status().isUnauthorized());
        verify(proxmox, never()).nodeCommand(anyString(), anyString());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM audit_log WHERE action_id='legacy-denied' AND result='denied'", Integer.class))
                .isEqualTo(2);
    }

    @Test
    void theRightKeyWorksFromAnywhereAndAWrongOneNever() throws Exception {
        mvc.perform(post("/node/pve/reboot").with(from("203.0.113.9")).header("Authorization", "Bearer " + KEY)).andExpect(status().isOk());
        verify(proxmox).nodeCommand("pve", "reboot");
        mvc.perform(post("/node/pve/reboot").with(from("192.0.2.3")).header("Authorization", "Bearer " + KEY + "x"))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/node/pve/reboot").with(from("192.168.1.20")).header("Authorization", "bearer " + KEY)).andExpect(status().isOk());
    }

    @Test
    void anAllowedNetworkNeedsNoKey() throws Exception {
        mvc.perform(post("/node/pve/shutdown").with(from("192.0.2.14"))).andExpect(status().isOk());
        mvc.perform(post("/node/pve/shutdown").with(from("2001:db8:0:0:0:0:0:5"))).andExpect(status().isOk());
        mvc.perform(post("/node/pve/shutdown").with(from("192.0.2.16"))).andExpect(status().isUnauthorized());
    }

    @Test
    void otherRoutesAreUntouched() throws Exception {
        mvc.perform(get("/api/auth/status").with(from("192.168.1.20"))).andExpect(status().isOk());
    }

    // ---- the decision table without a key or networks: the upgrade default ----

    @Test
    void withNothingConfiguredOnlyPrivateAndTailscaleAddressesGetIn() {
        SecretStore none = Mockito.mock(SecretStore.class);
        Mockito.when(none.get(anyString())).thenReturn(java.util.Optional.empty());
        LegacyAccessFilter f = new LegacyAccessFilter(new LegacyProperties(true, true, List.of()), none, Mockito.mock(AuditLog.class));
        for (String ip : new String[] {"127.0.0.1", "0:0:0:0:0:0:0:1", "192.168.1.20", "10.1.2.3", "172.20.0.1", "100.101.102.103", "fd7a:115c:a1e0::1"}) {
            assertThat(f.decide(null, ip, null)).as(ip).isEqualTo(LegacyAccessFilter.Verdict.OPEN_PRIVATE);
        }
        for (String ip : new String[] {"203.0.113.9", "8.8.8.8", "2001:4860::1", "100.128.0.1"}) {
            assertThat(f.decide(null, ip, null)).as(ip).isEqualTo(LegacyAccessFilter.Verdict.ADDRESS);
        }
    }

    @Test
    void bearerParsingAndComparison() {
        assertThat(LegacyAccessFilter.bearer("Bearer abc")).isEqualTo("abc");
        assertThat(LegacyAccessFilter.bearer("  bearer   abc ")).isEqualTo("abc");
        assertThat(LegacyAccessFilter.bearer("Basic abc")).isNull();
        assertThat(LegacyAccessFilter.bearer("Bearer ")).isNull();
        assertThat(LegacyAccessFilter.bearer(null)).isNull();
        assertThat(LegacyAccessFilter.constantTimeEquals("abc", "abc")).isTrue();
        assertThat(LegacyAccessFilter.constantTimeEquals("abc", "abcd")).isFalse();
    }
}
