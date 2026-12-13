-- Ledger change history and soft delete (suggestion 8).
-- Existing data: every expense stays live (deleted_at NULL), and each one gets one 'add' row so "changed by" has an
-- answer. Those back-filled rows have no before/after JSON (it was never recorded) and take created_at as their time:
-- the creator is the member in created_by, otherwise the recurring generator (recurring_month set) or the admin.
ALTER TABLE budget_expenses ADD COLUMN deleted_at TEXT;   -- ISO instant; NULL = live. A deleted entry no longer counts anywhere.

CREATE TABLE budget_expense_history (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    expense_id   INTEGER NOT NULL,                     -- no foreign key: the history outlives anything done to the row
    action       TEXT    NOT NULL CHECK (action IN ('add', 'edit', 'delete')),
    actor_kind   TEXT    NOT NULL CHECK (actor_kind IN ('admin', 'member', 'system')),
    actor_person INTEGER,                              -- the member's person id when actor_kind = 'member'
    changed_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    before_json  TEXT,                                 -- the entry before the change (NULL for 'add')
    after_json   TEXT,                                 -- the entry after the change (NULL for 'delete')
    CHECK ((actor_kind = 'member') = (actor_person IS NOT NULL))
);
CREATE INDEX idx_budget_expense_history_expense ON budget_expense_history (expense_id, id);

INSERT INTO budget_expense_history (expense_id, action, actor_kind, actor_person, changed_at)
SELECT id, 'add',
       CASE WHEN created_by IS NOT NULL THEN 'member' WHEN recurring_month IS NOT NULL THEN 'system' ELSE 'admin' END,
       created_by, created_at
FROM budget_expenses ORDER BY id;
