BEGIN;

CREATE TABLE IF NOT EXISTS shopping_list_items (
    item_id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    quantity NUMERIC(24,5) CHECK (quantity >= 0 AND quantity <> 'NaN'::numeric),
    unit VARCHAR(30),
    unit_key TEXT NOT NULL,
    notes VARCHAR(500),
    bought BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE UNIQUE INDEX IF NOT EXISTS shopping_list_item_match_idx ON shopping_list_items
    (user_id, LOWER(name), unit_key, COALESCE(notes, ''), (quantity IS NULL), bought);

CREATE TABLE IF NOT EXISTS shopping_list_submissions (
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    submission_id UUID NOT NULL,
    added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, submission_id)
);

COMMIT;
