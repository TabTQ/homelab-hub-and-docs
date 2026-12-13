package com.homelabhub.internal.budget;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.homelabhub.internal.budget.BudgetModels.Expense;
import com.homelabhub.internal.budget.BudgetModels.ExpenseSnapshot;
import com.homelabhub.internal.budget.BudgetModels.HistoryEntry;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.NoSuchElementException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * The change history of ledger entries (budget_expense_history): one row per add, edit and delete, with who did it and the
 * entry before and after as JSON. Rows are only ever inserted, never changed or removed, and always in the same transaction
 * as the change they describe.
 */
@Component
public class ExpenseHistory {

    /** Who made a change: the admin, a member (with their person id) or the recurring generator. */
    public record Actor(String kind, Long personId) {
        public static final Actor ADMIN = new Actor("admin", null);
        public static final Actor SYSTEM = new Actor("system", null);

        public static Actor member(long personId) {
            return new Actor("member", personId);
        }

        /** A member's person id, or null for the admin. */
        public static Actor of(Long memberId) {
            return memberId == null ? ADMIN : member(memberId);
        }
    }

    private final JdbcClient jdbc;
    private final ObjectMapper json;
    private final Clock clock;

    public ExpenseHistory(JdbcClient jdbc, ObjectMapper json, Clock clock) {
        this.jdbc = jdbc;
        this.json = json;
        this.clock = clock;
    }

    /** Now, as stored in changed_at and deleted_at (an ISO instant to the second). */
    String now() {
        return Instant.now(clock).truncatedTo(ChronoUnit.SECONDS).toString();
    }

    /** Call inside the transaction that makes the change. {@code before} is null for an add, {@code after} for a delete. */
    void record(long expenseId, String action, Actor actor, Expense before, Expense after) {
        jdbc.sql("INSERT INTO budget_expense_history (expense_id, action, actor_kind, actor_person, changed_at, before_json, after_json) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?)")
                .params(expenseId, action, actor.kind(), actor.personId(), now(),
                        write(before), write(after))
                .update();
    }

    /** Oldest first. 404 (NoSuchElementException) when there never was such an entry; a deleted entry still has its history. */
    public List<HistoryEntry> of(long expenseId) {
        boolean exists = jdbc.sql("SELECT COUNT(*) FROM budget_expenses WHERE id = ?").param(expenseId).query(Long.class).single() > 0;
        if (!exists) {
            throw new NoSuchElementException("No such expense");
        }
        return jdbc.sql("""
                SELECT h.id, h.expense_id, h.action, h.changed_at, h.actor_kind, h.actor_person, p.name, h.before_json, h.after_json
                FROM budget_expense_history h LEFT JOIN budget_people p ON p.id = h.actor_person
                WHERE h.expense_id = ? ORDER BY h.id""")
                .param(expenseId)
                .query((rs, n) -> new HistoryEntry(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getString(4), rs.getString(5),
                        rs.getObject(6) == null ? null : rs.getLong(6), rs.getString(7), read(rs.getString(8)), read(rs.getString(9))))
                .list();
    }

    private String write(Expense e) {
        if (e == null) {
            return null;
        }
        try {
            return json.writeValueAsString(ExpenseSnapshot.of(e));
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Cannot write the expense history", ex);
        }
    }

    private Object read(String text) {
        if (text == null) {
            return null;
        }
        try {
            return json.readTree(text);
        } catch (JsonProcessingException ex) {
            return null;
        }
    }
}
