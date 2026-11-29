BEGIN;

ALTER TABLE recipe_ingredients ADD COLUMN IF NOT EXISTS position INTEGER CHECK (position > 0);

COMMIT;
