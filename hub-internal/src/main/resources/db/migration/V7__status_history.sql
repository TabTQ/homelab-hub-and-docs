-- Uptime history: one row each time a status check changes state (not one per check run), so a Pi with 50 checks
-- writes a handful of rows a day. Keyed by the check (kind|target|expectation), which survives reordering the YAML.
-- Rows older than the retention (30 days by default) are deleted as new ones arrive.
CREATE TABLE status_event (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    check_key TEXT    NOT NULL,
    state     TEXT    NOT NULL CHECK (state IN ('UP', 'DOWN', 'DEGRADED', 'UNKNOWN')),
    at_ms     INTEGER NOT NULL,
    detail    TEXT
);
CREATE INDEX idx_status_event_key_at ON status_event (check_key, at_ms);
