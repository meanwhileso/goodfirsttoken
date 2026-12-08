-- When the session last answered a donor's tool call (suggest_issues or
-- claim_issue), for the queue-idle rule in suggest_issues: an abandoned
-- until_limit session that never spends its budget stops hiding its queued
-- picks after a bounded time (see docs/how-it-works.md, Suggestions).
-- Null for sessions from before this column; they read as started_at.
ALTER TABLE donor_sessions ADD COLUMN last_active_at INTEGER;
