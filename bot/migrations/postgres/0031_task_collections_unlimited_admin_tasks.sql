-- Allow admin task collections to hold more than 100 tasks (regular users remain capped at 100
-- in application validation). Keep the JSON array type check, and widen download telemetry's
-- task_count from SMALLINT to INTEGER so large exports never overflow.
ALTER TABLE task_collections
    DROP CONSTRAINT IF EXISTS task_collections_task_ids_check;

ALTER TABLE task_collections
    ADD CONSTRAINT task_collections_task_ids_check CHECK (jsonb_typeof(task_ids) = 'array');

ALTER TABLE task_collection_downloads
    ALTER COLUMN task_count TYPE INTEGER;
