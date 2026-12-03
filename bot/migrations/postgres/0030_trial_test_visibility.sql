-- Allow admins to temporarily hide trial tests from students while keeping them in admin.
ALTER TABLE trial_tests
    ADD COLUMN IF NOT EXISTS is_hidden BOOLEAN NOT NULL DEFAULT FALSE;
