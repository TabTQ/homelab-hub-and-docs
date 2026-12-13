package com.homelabhub.internal.docker;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.junit.jupiter.api.Test;

class SshExecDecodingTest {

    @Test
    void aCharacterSplitAcrossTwoReadsComesOutWhole() {
        byte[] all = "pull ✓ done — ok".getBytes(StandardCharsets.UTF_8);
        int split = "pull ".getBytes(StandardCharsets.UTF_8).length + 1; // inside the 3-byte check mark
        SshExec.Utf8Chunks d = new SshExec.Utf8Chunks();
        String first = d.decode(Arrays.copyOfRange(all, 0, split), split);
        byte[] rest = Arrays.copyOfRange(all, split, all.length);
        String second = d.decode(rest, rest.length);
        assertThat(first).isEqualTo("pull ");
        assertThat(first + second + d.finish()).isEqualTo("pull ✓ done — ok");
    }

    @Test
    void aStreamThatEndsMidCharacterEndsWithOneReplacementMark() {
        byte[] check = "✓".getBytes(StandardCharsets.UTF_8);
        SshExec.Utf8Chunks d = new SshExec.Utf8Chunks();
        assertThat(d.decode(new byte[] {'a', check[0], check[1]}, 3)).isEqualTo("a");
        assertThat(d.finish()).isEqualTo("�");
    }
}
