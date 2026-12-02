BEGIN;

CREATE TABLE IF NOT EXISTS schema_migrations (
    filename TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE recipes ADD COLUMN IF NOT EXISTS image_source_url TEXT;

CREATE INDEX IF NOT EXISTS idx_recipes_created_at_id
    ON recipes (created_at DESC, recipe_id DESC);

CREATE INDEX IF NOT EXISTS idx_recipes_featured
    ON recipes (recipe_id)
    WHERE is_featured = TRUE;

CREATE INDEX IF NOT EXISTS idx_recipe_ingredients_ingredient_id
    ON recipe_ingredients (ingredient_id);

CREATE INDEX IF NOT EXISTS idx_follow_requests_requester_id
    ON follow_requests (requester_id);

COMMIT;
