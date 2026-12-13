package com.homelabhub.internal.budget;

import com.homelabhub.internal.budget.BalanceCalculator.Statement;
import java.util.List;
import java.util.Map;

/** JSON shapes of the budget API (plan 5.4). All amounts are integer paise, dates ISO strings. */
public final class BudgetModels {

    private BudgetModels() {}

    /** A login of a person (admin view only; members get {@code null}). Times are ISO instants or null. */
    public record AccountInfo(boolean canAdd, boolean disabled, boolean mustChange, String resetRequestedAt, String lastLoginAt) {}

    public record Person(long id, String name, boolean archived, int version, long expenseCount, long recurringCount, AccountInfo account) {}

    /** The short form used inside month views and statements. */
    public record PersonRef(long id, String name, boolean archived) {}

    public record Share(long personId, long paise) {}

    /**
     * One ledger entry. {@code changedAt}, {@code changedBy} and {@code changedByPersonId} describe the latest change in its
     * history: {@code changedBy} is "admin", "member" (then {@code changedByPersonId} is that person) or "system" (generated
     * from a recurring expense); all three are null only for an entry that has no history yet.
     */
    public record Expense(long id, String name, long amountPaise, long paidBy, String date, boolean daySet,
                          Long recurringId, String recurringMonth, int version, List<Share> shares, Long createdBy,
                          String changedAt, String changedBy, Long changedByPersonId) {
        /** An entry added by the admin or generated (no member created it). */
        public Expense(long id, String name, long amountPaise, long paidBy, String date, boolean daySet, Long recurringId,
                       String recurringMonth, int version, List<Share> shares) {
            this(id, name, amountPaise, paidBy, date, daySet, recurringId, recurringMonth, version, shares, null);
        }

        public Expense(long id, String name, long amountPaise, long paidBy, String date, boolean daySet, Long recurringId,
                       String recurringMonth, int version, List<Share> shares, Long createdBy) {
            this(id, name, amountPaise, paidBy, date, daySet, recurringId, recurringMonth, version, shares, createdBy, null, null, null);
        }
    }

    /** The parts of an entry the history keeps as "before" and "after" (no history fields, so a snapshot never nests). */
    public record ExpenseSnapshot(long id, String name, long amountPaise, long paidBy, String date, boolean daySet,
                                  Long recurringId, String recurringMonth, int version, List<Share> shares, Long createdBy) {
        static ExpenseSnapshot of(Expense e) {
            return new ExpenseSnapshot(e.id(), e.name(), e.amountPaise(), e.paidBy(), e.date(), e.daySet(), e.recurringId(),
                    e.recurringMonth(), e.version(), e.shares(), e.createdBy());
        }
    }

    /**
     * One change of an entry, oldest first in GET /expenses/{id}/history. {@code action} is add, edit or delete;
     * {@code before}/{@code after} are {@link ExpenseSnapshot} objects (null for add/delete respectively, and both null for
     * rows written when the history was introduced). {@code changedByName} is the member's current name.
     */
    public record HistoryEntry(long id, long expenseId, String action, String changedAt, String changedBy, Long changedByPersonId,
                               String changedByName, Object before, Object after) {}

    public record Recurring(long id, String name, long amountPaise, long paidBy, List<Long> splitIds, String startMonth,
                            String endMonth, Integer day, int version, boolean ended) {}

    public record Settlement(long id, long fromId, long toId, long paise, String date, String note) {}

    public record HistoryMonth(String month, Map<String, Long> paidPaise, long totalPaise) {}

    /** {@code today} is the date in the budget's zone (used for "This month" and the default settlement date). */
    public record MonthView(String month, String from, String to, String today, List<PersonRef> people, List<Expense> expenses,
                            Statement statement, List<Settlement> settlements, List<HistoryMonth> history) {}

    /** A statement for any date range (the export preview and the PDF use the same object). */
    public record StatementView(String from, String to, List<PersonRef> people, Statement statement,
                                List<Expense> expenses, List<Settlement> settlements) {}
}
