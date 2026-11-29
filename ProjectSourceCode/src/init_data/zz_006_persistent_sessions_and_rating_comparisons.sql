BEGIN;

CREATE TABLE IF NOT EXISTS app_sessions (
    sid TEXT PRIMARY KEY,
    data JSONB NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS app_sessions_expiry_idx ON app_sessions (expires_at);

CREATE TABLE IF NOT EXISTS rating_comparisons (
    comparison_id UUID PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
    recipe_id INTEGER NOT NULL REFERENCES recipes (recipe_id) ON DELETE CASCADE,
    session_id TEXT NOT NULL,
    state JSONB NOT NULL,
    step INTEGER NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (clock_timestamp() + INTERVAL '1 hour')
);

CREATE INDEX IF NOT EXISTS rating_comparisons_user_expiry_idx
    ON rating_comparisons (user_id, expires_at DESC, comparison_id);
CREATE INDEX IF NOT EXISTS rating_comparisons_expiry_idx ON rating_comparisons (expires_at);

COMMIT;
