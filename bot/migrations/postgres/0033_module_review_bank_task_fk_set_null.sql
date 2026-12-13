-- Complete migration 0017: prevent hard-deleting a trashed bank task or twin
-- from cascading and destroying student review history in module_review_attempts.
DO $$
DECLARE
    fk_name text;
BEGIN
    FOR fk_name IN
        SELECT c.conname
        FROM pg_constraint c
        JOIN pg_class rel ON rel.oid = c.conrelid
        JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
        JOIN pg_attribute att ON att.attrelid = c.conrelid AND att.attnum = ANY(c.conkey)
        WHERE c.contype = 'f'
          AND nsp.nspname = current_schema()
          AND rel.relname = 'module_review_attempts'
          AND att.attname = 'bank_task_id'
    LOOP
        EXECUTE format('ALTER TABLE module_review_attempts DROP CONSTRAINT %I', fk_name);
    END LOOP;
END $$;

ALTER TABLE module_review_attempts
    ALTER COLUMN bank_task_id DROP NOT NULL;

ALTER TABLE module_review_attempts
    ADD CONSTRAINT fk_module_review_attempts_bank_task_id
        FOREIGN KEY (bank_task_id) REFERENCES bank_tasks (id)
        ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE;
