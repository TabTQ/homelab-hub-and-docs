package com.homelabhub.internal.auth;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.homelabhub.internal.TestSupport;
import com.homelabhub.internal.proxmox.ProxmoxClient;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = "hub.auth.mode=none")
@AutoConfigureMockMvc
class AuthModeNoneTest {
    private static final Path DIR = TestSupport.tempDir();

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry r) {
        TestSupport.useTempDatabase(r, DIR);
    }

    @Autowired MockMvc mvc;
    @MockitoBean ProxmoxClient proxmox;

    @Test
    void modeNoneOpensEverything() throws Exception {
        mvc.perform(get("/api/me")).andExpect(status().isOk());
    }

    /** Suggestion 5: with no login the config is read-only, so nobody can aim a ${secret:X} reference at their own server. */
    @Test
    void modeNoneMakesTheConfigReadOnly() throws Exception {
        String etag = mvc.perform(get("/api/admin/config")).andExpect(status().isOk()).andExpect(jsonPath("$.readOnly").value(true))
                .andReturn().getResponse().getHeader("ETag");
        mvc.perform(put("/api/admin/config").with(csrf()).header("If-Match", etag).contentType("application/json")
                        .content("{\"text\":\"version: 1\\ntitle: x\\n\"}"))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.error").value("read_only"));
        mvc.perform(post("/api/admin/config/versions/1/restore").with(csrf()).header("If-Match", etag))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.error").value("read_only"));
        mvc.perform(post("/api/admin/config/validate").with(csrf()).contentType("application/json").content("{\"text\":\"version: 1\\n\"}"))
                .andExpect(status().isOk());
    }
}
