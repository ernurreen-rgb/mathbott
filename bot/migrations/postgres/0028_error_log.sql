-- Errors the API raised and errors students' browsers hit, for the admin page /admin/errors
-- (Sentry was removed on 2026-12-01). One row per distinct error, by fingerprint, with a running
-- count and the latest occurrence; error_log_days keeps the count per UTC day. Messages, paths and
-- stacks are scrubbed of emails and tokens before they are stored (bot/utils/error_scrub.py).
-- The nightly maintenance run deletes errors not seen for ERROR_LOG_RETENTION_DAYS (30).
CREATE TABLE error_log (
    fingerprint TEXT PRIMARY KEY CHECK (char_length(fingerprint) = 64),
    source TEXT NOT NULL CHECK (source IN ('server', 'client')),
    name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
    message TEXT NOT NULL DEFAULT '' CHECK (char_length(message) <= 500),
    path TEXT NOT NULL DEFAULT '' CHECK (char_length(path) <= 200),
    method TEXT NOT NULL DEFAULT '' CHECK (char_length(method) <= 8),
    stack TEXT NOT NULL DEFAULT '' CHECK (char_length(stack) <= 4000),
    user_agent TEXT NOT NULL DEFAULT '' CHECK (char_length(user_agent) <= 300),
    release TEXT NOT NULL DEFAULT '' CHECK (char_length(release) <= 64),
    last_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
    last_request_id TEXT NOT NULL DEFAULT '' CHECK (char_length(last_request_id) <= 64),
    count BIGINT NOT NULL DEFAULT 1 CHECK (count >= 0),
    first_seen_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
    last_seen_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
    -- Set by an admin; a new occurrence clears it, so the error shows as open again.
    resolved_at TEXT
);

CREATE INDEX idx_error_log_last_seen ON error_log (last_seen_at DESC);

CREATE TABLE error_log_days (
    fingerprint TEXT NOT NULL REFERENCES error_log(fingerprint) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
    day TEXT NOT NULL CHECK (day ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
    count BIGINT NOT NULL DEFAULT 0 CHECK (count >= 0),
    PRIMARY KEY (fingerprint, day)
);

CREATE INDEX idx_error_log_days_day ON error_log_days (day);
