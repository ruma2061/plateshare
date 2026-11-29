-- User-supplied recipe photos live alongside recipes and follow their lifecycle.
BEGIN;
CREATE TABLE IF NOT EXISTS recipe_photos (
    recipe_id INTEGER PRIMARY KEY REFERENCES recipes(recipe_id) ON DELETE CASCADE,
    photo_bytes BYTEA NOT NULL CHECK (octet_length(photo_bytes) BETWEEN 1 AND 5242880)
);
COMMIT;
