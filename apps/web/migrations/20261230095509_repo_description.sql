-- The code repo's description, as GitHub gave it when the sync last read the
-- repo, for the projects list. Null when it has none, or before the sync
-- read it.

ALTER TABLE issue_syncs ADD COLUMN description TEXT;
