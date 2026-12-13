package com.homelabhub.internal.auth;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.homelabhub.internal.TestSupport;
import com.homelabhub.internal.proxmox.ProxmoxClient;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

/** Suggestions 3 and 4 through the real filter chain. Own context: the limiters keep state. */
@SpringBootTest
@AutoConfigureMockMvc
class OriginAndLimitsTest {

    private static final Path DIR = TestSupport.tempDir();

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry r) {
        TestSupport.useTempDatabase(r, DIR);
        r.add("hub.auth.password-hash", () -> new BCryptPasswordEncoder(4).encode("right"));
    }

    @Autowired MockMvc mvc;
    @MockitoBean ProxmoxClient proxmox;

    private org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder login(String password) {
        return post("/api/auth/login").contentType(MediaType.APPLICATION_JSON).content("{\"password\":\"" + password + "\"}");
    }

    @Test
    void aWriteFromAnotherOriginIsRefusedBeforeAnythingElse() throws Exception {
        mvc.perform(login("right").header("Host", "192.0.2.5:3010").header("Origin", "http://192.0.2.5:8080"))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.error").value("bad_origin"));
        mvc.perform(login("right").header("Host", "192.0.2.5:3010").header("Origin", "null"))
                .andExpect(status().isForbidden());
        mvc.perform(login("right").header("Host", "192.0.2.5:3010").header("Referer", "http://evil.example/page"))
                .andExpect(status().isForbidden());
        // The legacy routes are writes too: a page on another port cannot use them, a script with no Origin still can.
        mvc.perform(post("/wake").contentType(MediaType.APPLICATION_JSON).content("{}")
                        .header("Host", "192.0.2.5:3010").header("Origin", "http://192.0.2.5:8080"))
                .andExpect(status().isForbidden());
    }

    @Test
    void ourOwnPagesAndScriptsGetThrough() throws Exception {
        mvc.perform(login("right").header("Host", "192.0.2.6:3010").header("Origin", "http://192.0.2.6:3010")).andExpect(status().isOk());
        mvc.perform(login("right").header("Host", "192.0.2.6:3010").header("Referer", "http://192.0.2.6:3010/#/login")).andExpect(status().isOk());
        mvc.perform(login("right")).andExpect(status().isOk());
    }

    @Test
    void ledgerMembersCannotLockTheAdminOut() throws Exception {
        // 40 wrong member sign-ins from 10 addresses: more than the admin's global cap of 30.
        for (int ip = 0; ip < 10; ip++) {
            String addr = "198.51.100." + ip;
            for (int i = 0; i < 4; i++) {
                mvc.perform(post("/api/member/login").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"nobody\",\"password\":\"x\"}")
                        .with(r -> { r.setRemoteAddr(addr); return r; }))
                        // 401, then 429 once the members' own global cap (30) is reached
                        .andExpect(res -> org.assertj.core.api.Assertions.assertThat(res.getResponse().getStatus()).isIn(401, 429));
            }
        }
        mvc.perform(post("/api/member/login").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"nobody\",\"password\":\"x\"}")
                .with(r -> { r.setRemoteAddr("198.51.100.201"); return r; })).andExpect(status().isTooManyRequests());
        mvc.perform(login("right").with(r -> { r.setRemoteAddr("198.51.100.200"); return r; })).andExpect(status().isOk());
    }
}
