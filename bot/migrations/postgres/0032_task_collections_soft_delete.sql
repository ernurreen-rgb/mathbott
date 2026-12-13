-- Deleting a task collection now marks it deleted instead of removing the row, so the admin
-- statistics («Құрастырғыш» tab) keep counting the collections made in a period and can tie each
-- download to its collection. The constructor never shows a deleted collection again; its header
-- text and images are cleared when it is deleted (see repositories/task_collection_repository.py).
ALTER TABLE task_collections
    ADD COLUMN IF NOT EXISTS deleted_at TEXT;

CREATE INDEX IF NOT EXISTS idx_task_collections_live_user
    ON task_collections (user_id, updated_at DESC, id DESC)
    WHERE deleted_at IS NULL;
