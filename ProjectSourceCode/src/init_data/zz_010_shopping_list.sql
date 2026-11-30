BEGIN;

CREATE TABLE IF NOT EXISTS shopping_list_items (
    item_id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    quantity NUMERIC CHECK (quantity >= 0 AND SCALE(quantity) <= 5 AND quantity < 'Infinity'::numeric),
    unit VARCHAR(30),
    unit_key TEXT NOT NULL,
    notes TEXT,
    bought BOOLEAN NOT NULL DEFAULT FALSE,
    version INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS shopping_list_owner_idx ON shopping_list_items (user_id);

CREATE TABLE IF NOT EXISTS shopping_list_submissions (
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    submission_id UUID NOT NULL,
    added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, submission_id)
);

COMMIT;
