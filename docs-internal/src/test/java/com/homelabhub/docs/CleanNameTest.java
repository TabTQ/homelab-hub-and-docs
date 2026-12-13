package com.homelabhub.docs;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

class CleanNameTest {

    @Test
    void keepsOnlyTheLastPathSegment() {
        assertThat(DocsService.cleanName("C:\\Users\\me\\photo.png")).isEqualTo("photo.png");
        assertThat(DocsService.cleanName("../../etc/passwd")).isEqualTo("passwd");
        assertThat(DocsService.cleanName("a/b\\c/d.txt")).isEqualTo("d.txt");
    }

    @Test
    void stripsControlCharactersAndQuotes() {
        assertThat(DocsService.cleanName("re\"port\n.pdf ")).isEqualTo("report.pdf");
        assertThat(DocsService.cleanName(null)).isEqualTo("file");
        assertThat(DocsService.cleanName("dir/")).isEqualTo("file");
    }

    @Test
    @Timeout(2)
    void longNamesWithoutSlashesStayFast() {
        String name = "a".repeat(200_000);
        assertThat(DocsService.cleanName(name)).hasSize(200);
    }
}
