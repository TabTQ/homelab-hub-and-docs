package com.homelabhub.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.mock.env.MockPropertySource;

class SecretFileEnvironmentTest {

    @TempDir Path dir;

    private StandardEnvironment env(MockPropertySource props) {
        StandardEnvironment env = new StandardEnvironment();
        env.getPropertySources().addFirst(props);
        new SecretFileEnvironment().postProcessEnvironment(env, null);
        return env;
    }

    @Test
    void aFileBecomesTheValueWithoutItsTrailingNewline() throws Exception {
        Path f = Files.writeString(dir.resolve("token"), "user@pve!hub=0000-1111\n\n");
        StandardEnvironment env = env(new MockPropertySource().withProperty("PROXMOX_API_TOKEN_FILE", f.toString())
                .withProperty("PROXMOX_API_TOKEN", "")
                .withProperty("hub.proxmox.token", "${PROXMOX_API_TOKEN:}"));
        assertThat(env.getProperty("PROXMOX_API_TOKEN")).isEqualTo("user@pve!hub=0000-1111");
        assertThat(env.getProperty("hub.proxmox.token")).isEqualTo("user@pve!hub=0000-1111");
    }

    @Test
    void nothingChangesWithoutAFileVariable() {
        StandardEnvironment env = env(new MockPropertySource().withProperty("DOCS_GH_TOKEN", "direct"));
        assertThat(env.getProperty("DOCS_GH_TOKEN")).isEqualTo("direct");
        assertThat(env.getPropertySources().contains(SecretFileEnvironment.SOURCE)).isFalse();
    }

    @Test
    void bothSetOrABadFileStopsTheStart() throws Exception {
        Path f = Files.writeString(dir.resolve("t"), "x");
        assertThatThrownBy(() -> env(new MockPropertySource().withProperty("DOCS_CF_API_TOKEN_FILE", f.toString())
                .withProperty("DOCS_CF_API_TOKEN", "y"))).hasMessageContaining("Both DOCS_CF_API_TOKEN and DOCS_CF_API_TOKEN_FILE");
        assertThatThrownBy(() -> env(new MockPropertySource().withProperty("DOCS_GH_TOKEN_FILE", dir.resolve("missing").toString())))
                .hasMessageContaining("not a readable file");
        Path empty = Files.writeString(dir.resolve("e"), "\n");
        assertThat(env(new MockPropertySource().withProperty("DOCS_GH_TOKEN_FILE", empty.toString())).getProperty("DOCS_GH_TOKEN")).isNull();
        Path two = Files.writeString(dir.resolve("two"), "a\nb\n");
        assertThatThrownBy(() -> env(new MockPropertySource().withProperty("DOCS_GH_TOKEN_FILE", two.toString()))).hasMessageContaining("single line");
    }
}
