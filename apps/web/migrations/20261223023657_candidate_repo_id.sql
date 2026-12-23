-- candidate repo id
-- Created 2026-12-23T02:36:57.488Z

-- Older finds have no ID. A repo name can pass to another repo, so leave it unknown.
ALTER TABLE crawl_candidates ADD COLUMN repo_id INTEGER CHECK (repo_id > 0);
