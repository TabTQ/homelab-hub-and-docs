package com.homelabhub.internal.audit;

import static org.assertj.core.api.Assertions.assertThat;

import com.homelabhub.internal.TestSupport;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** Suggestion 1: the audit table is bounded and stored values cannot carry control characters. */
@SpringBootTest
class AuditLogTest {

    private static final Path DIR = TestSupport.tempDir();

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry r) {
        TestSupport.useTempDatabase(r, DIR);
    }

    @Autowired JdbcTemplate jdbc;
    @Autowired JdbcClient client;

    @BeforeEach
    void clean() {
        jdbc.update("DELETE FROM audit_log");
    }

    @Test
    void keepsOnlyTheNewestRows() {
        AuditLog small = new AuditLog(client, 3);
        for (int i = 1; i <= 7; i++) {
            small.record(AuditLog.Source.legacy, "wake", "t" + i, AuditLog.Result.ok, null, "192.0.2.1", null);
        }
        List<String> targets = jdbc.queryForList("SELECT target FROM audit_log ORDER BY id", String.class);
        assertThat(targets).containsExactly("t5", "t6", "t7");
        assertThat(AuditLog.KEEP).isEqualTo(50_000);
    }

    @Test
    void controlCharactersNeverReachTheTable() {
        new AuditLog(client).record(AuditLog.Source.legacy, "toggle\r\nfake", "pve\n2026-01-01 INFO forged\u001b[31m‮",
                AuditLog.Result.denied, "a b", "192.0.2.1", "agent\u0000x");
        var row = jdbc.queryForMap("SELECT action_id, target, detail, user_agent FROM audit_log");
        assertThat(row.values()).allSatisfy(v -> assertThat((String) v).doesNotContainPattern("[\\p{Cntrl}\\u2028\\u2029\\p{Cf}]"));
        assertThat(row.get("target")).isEqualTo("pve 2026-01-01 INFO forged [31m ");
        assertThat(AuditLog.clean("plain text")).isEqualTo("plain text");
        assertThat(AuditLog.clip("x".repeat(600))).hasSize(503);
    }
}
