package com.homelabhub.internal.budget;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;

/** V8 on a database that already holds ledger entries: nothing is lost, every entry stays live and gets one history row. */
class ExpenseHistoryMigrationTest {

    @TempDir Path dir;

    @Test
    void existingEntriesStayLiveAndGetAnAddRowWithTheRightActor() {
        SingleConnectionDataSource ds = new SingleConnectionDataSource("jdbc:sqlite:" + dir.resolve("hub.db") + "?foreign_keys=on", true);
        Flyway.configure().dataSource(ds).target("7").load().migrate();
        JdbcClient jdbc = JdbcClient.create(ds);
        jdbc.sql("INSERT INTO budget_people (id, name) VALUES (1, 'A'), (2, 'B')").update();
        jdbc.sql("INSERT INTO budget_recurring (id, name, amount_paise, paid_by, start_month) VALUES (5, 'Rent', 100, 1, '2026-01')").update();
        jdbc.sql("""
                INSERT INTO budget_expenses (id, name, amount_paise, paid_by, expense_date, day_set, recurring_id, recurring_month, created_by, created_at)
                VALUES (10, 'by admin', 100, 1, '2026-01-02', 1, NULL, NULL, NULL, '2026-01-02T10:00:00Z'),
                       (11, 'by member', 200, 2, '2026-01-03', 1, NULL, NULL, 2, '2026-01-03T10:00:00Z'),
                       (12, 'generated', 100, 1, '2026-01-15', 0, 5, '2026-01', NULL, '2026-01-04T10:00:00Z'),
                       (13, 'generated, definition gone', 100, 1, '2025-12-15', 0, NULL, '2025-12', NULL, '2026-01-05T10:00:00Z')""").update();
        jdbc.sql("INSERT INTO budget_expense_shares (expense_id, person_id, share_paise) VALUES (10, 1, 50), (10, 2, 50), (11, 2, 200)").update();

        Flyway.configure().dataSource(ds).load().migrate();

        assertThat(jdbc.sql("SELECT COUNT(*) FROM budget_expenses WHERE deleted_at IS NULL").query(Long.class).single()).isEqualTo(4);
        assertThat(jdbc.sql("SELECT COUNT(*) FROM budget_expense_shares").query(Long.class).single()).isEqualTo(3);
        List<Map<String, Object>> rows = jdbc.sql(
                "SELECT expense_id, action, actor_kind, actor_person, changed_at, before_json, after_json FROM budget_expense_history ORDER BY expense_id")
                .query().listOfRows();
        assertThat(rows).hasSize(4);
        assertThat(rows).extracting(r -> r.get("actor_kind")).containsExactly("admin", "member", "system", "system");
        assertThat(rows.get(1).get("actor_person")).isEqualTo(2);
        assertThat(rows.get(0).get("changed_at")).isEqualTo("2026-01-02T10:00:00Z");
        assertThat(rows).allSatisfy(r -> {
            assertThat(r.get("action")).isEqualTo("add");
            assertThat(r.get("before_json")).isNull();
            assertThat(r.get("after_json")).isNull();
        });
        ds.destroy();
    }
}
