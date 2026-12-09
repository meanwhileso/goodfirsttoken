-- When the session last called suggest_issues or claim_issue, and when it
-- started until one of them does. Null for sessions made before this
-- migration, which read as their started_at.

ALTER TABLE donor_sessions ADD COLUMN active_at INTEGER;
